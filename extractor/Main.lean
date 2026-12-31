import Lean
import ProofZoom

open Lean ProofZoom

namespace ProofZoomCLI

structure CliArgs where
  projectRoot : System.FilePath
  theoremName : String
  out?        : Option System.FilePath
  bundleDir?  : Option System.FilePath
  streamDir?  : Option System.FilePath
  withSteps   : Bool
  gzip        : Bool

structure StepsModuleArgs where
  projectRoot : System.FilePath
  moduleName  : String
  relFile     : String
  base        : System.FilePath
  out         : System.FilePath

def version : String := "0.5.0"

def usage : String :=
  "usage: proofzoom <project-root> <TheoremName> [--out <file>] [--bundle-dir <dir>] [--stream-ndjson <dir>] [--gzip] [--with-steps|--no-steps]\n       proofzoom --steps-module <project-root> <Module> --base <base.json> --file <rel.lean> --out <steps.json>\n       proofzoom --version\n\nAn --out path ending in .gz emits deterministic gzip; --gzip forces it for other paths.\n--stream-ndjson is a streaming Phase-1 (.olean-only, no L3 steps) export for the offline DuckDB/Parquet indexer."

private def parseArgs (args : List String) : Except String CliArgs :=
  let rec loop (pos : List String) (out? : Option System.FilePath)
      (bundleDir? : Option System.FilePath) (streamDir? : Option System.FilePath)
      (withSteps : Bool) (gzip : Bool) : List String → Except String CliArgs
    | [] =>
      match pos.reverse, out? with
      | [root, thm], none =>
        .ok { projectRoot := root, theoremName := thm, out? := none,
              bundleDir? := bundleDir?, streamDir? := streamDir?,
              withSteps := withSteps, gzip := gzip }
      | [root, thm], some out =>
        .ok { projectRoot := root, theoremName := thm, out? := some out,
              bundleDir? := bundleDir?, streamDir? := streamDir?,
              withSteps := withSteps, gzip := gzip }
      | _, _ => .error usage
    | "--out" :: rest =>
      match rest with
      | out :: rest' => loop pos (some out) bundleDir? streamDir? withSteps gzip rest'
      | [] => .error "--out requires a file path"
    | "--bundle-dir" :: rest =>
      match rest with
      | dir :: rest' => loop pos out? (some dir) streamDir? withSteps gzip rest'
      | [] => .error "--bundle-dir requires a directory path"
    | "--stream-ndjson" :: rest =>
      match rest with
      | dir :: rest' => loop pos out? bundleDir? (some dir) withSteps gzip rest'
      | [] => .error "--stream-ndjson requires a directory path"
    | "--with-steps" :: rest => loop pos out? bundleDir? streamDir? true gzip rest
    | "--no-steps" :: rest => loop pos out? bundleDir? streamDir? false gzip rest
    | "--gzip" :: rest => loop pos out? bundleDir? streamDir? withSteps true rest
    | "--help" :: _ | "-h" :: _ => .error usage
    | arg :: rest => loop (arg :: pos) out? bundleDir? streamDir? withSteps gzip rest
  loop [] none none none true false args

private def parseStepsModuleArgs (args : List String) : Except String StepsModuleArgs := do
  -- args starts after the leading --steps-module flag.
  let rec loop (pos : List String) (base? : Option System.FilePath)
      (file? : Option String) (out? : Option System.FilePath) :
      List String → Except String StepsModuleArgs
    | [] =>
      match pos.reverse, base?, file?, out? with
      | [root, modName], some base, some file, some out =>
        .ok { projectRoot := root, moduleName := modName, relFile := file, base := base, out := out }
      | _, _, _, _ => .error usage
    | "--base" :: rest =>
      match rest with
      | base :: rest' => loop pos (some base) file? out? rest'
      | [] => .error "--base requires a file path"
    | "--file" :: rest =>
      match rest with
      | file :: rest' => loop pos base? (some file) out? rest'
      | [] => .error "--file requires a relative source path"
    | "--out" :: rest =>
      match rest with
      | out :: rest' => loop pos base? file? (some out) rest'
      | [] => .error "--out requires a file path"
    | arg :: rest => loop (arg :: pos) base? file? out? rest
  loop [] none none none args

private def stringToName (s : String) : Name :=
  s.splitOn "." |>.foldl (fun n part =>
    if part.isEmpty then n else Name.str n part) Name.anonymous

private def joinWith (sep : String) (parts : List String) : String :=
  parts.foldl (fun acc p =>
    if acc.isEmpty then p else acc ++ sep ++ p) ""

private partial def collectModules (root : System.FilePath) :
    IO (Array (Name × String)) := do
  let rec go (dir : System.FilePath) (partsRev : List String) :
      IO (Array (Name × String)) := do
    let entries ← dir.readDir
    let mut result := #[]
    for entry in entries do
      let fname := entry.fileName
      if fname.startsWith "." || fname == "node_modules" then
        continue
      let p := entry.path
      if ← p.isDir then
        let sub ← go p (fname :: partsRev)
        result := result ++ sub
      else if p.extension == some "lean" then
        if partsRev.isEmpty && (fname == "lakefile.lean" || fname == "Lakefile.lean") then
          continue
        let stem := ((System.FilePath.mk fname).withExtension "").toString
        let folderParts := partsRev.reverse
        let moduleParts := folderParts ++ [stem]
        let moduleName := stringToName (joinWith "." moduleParts)
        let relFile := joinWith "/" (folderParts ++ [fname])
        result := result.push (moduleName, relFile)
    return result
  let mods ← go root []
  return mods.qsort fun a b => a.1.toString < b.1.toString

private def oleanPath (root : System.FilePath) (relFile : String) : System.FilePath :=
  let rel := System.FilePath.mk relFile
  (root / ".lake" / "build" / "lib" / "lean" / rel).withExtension "olean"

private def readToolchain (root : System.FilePath) : IO String := do
  let p := root / "lean-toolchain"
  if ← p.pathExists then
    return (← IO.FS.readFile p).trimAscii.toString
  else
    return s!"leanprover/lean4:v{Lean.versionString}"

/-- Collect build library directories of dependencies vendored under
`.lake/packages/*`. These are only added to the Lean search path so imported
package modules resolve; their sources are never walked or elaborated as
project modules. -/
private partial def collectPackageLibDirs (root : System.FilePath) :
    IO (Array System.FilePath) := do
  let packagesDir := root / ".lake" / "packages"
  if !(← packagesDir.pathExists) then
    return #[]
  let entries ← packagesDir.readDir
  let mut dirs := #[]
  for entry in entries do
    let p := entry.path
    if ← p.isDir then
      let libDir := p / ".lake" / "build" / "lib" / "lean"
      if ← libDir.pathExists then
        dirs := dirs.push libDir
  return dirs.qsort fun a b => a.toString < b.toString

private unsafe def initProjectSearchPath (root : System.FilePath) : IO Unit := do
  let libDir := root / ".lake" / "build" / "lib" / "lean"
  let packageLibDirs ← collectPackageLibDirs root
  let sysroot ← Lean.findSysroot
  Lean.initSearchPath sysroot (libDir :: packageLibDirs.toList)
  Lean.enableInitializersExecution

private unsafe def loadEnvironment (root : System.FilePath)
    (moduleNames : Array Name) : IO Environment := do
  initProjectSearchPath root
  let imports := moduleNames.map fun m => ({ module := m : Import })
  Lean.importModules imports {} (leakEnv := true) (loadExts := true) (level := .private)

/-- Deterministic merge of per-module worker step nodes into the phase-1
declaration graph. Duplicate ids are dropped keeping the first (base) node. -/
private def mergeStepNodes (base : Array Node) (extra : Array Node) : Array Node :=
  let all := (base ++ extra).qsort fun a b => a.id < b.id
  all.foldl (init := #[]) fun acc n =>
    match acc.back? with
    | some prev => if prev.id == n.id then acc else acc.push n
    | none => acc.push n

private structure ModuleWork where
  moduleName : String
  relFile    : String

private def modulesNeedingSteps (g : Graph) : Array ModuleWork := Id.run do
  let mut seen : Std.TreeMap String String := {}
  for n in g.nodes do
    if n.isProjectLocal && n.declarationKind == "theorem" && n.role != "step" then
      match n.source? with
      | some span =>
        if !seen.contains n.module then
          seen := seen.insert n.module span.file
      | none => pure ()
  return (seen.toArray.map fun (m, f) => { moduleName := m, relFile := f : ModuleWork })
    |>.qsort fun a b => a.moduleName < b.moduleName

/--
Phase 2: invoke an isolated `--steps-module` subprocess per project-local
module, merging deterministic step nodes in sorted order. A failed module is
reported as a warning and leaves the declaration-level graph intact.
-/
private unsafe def attachStepsIsolated (g : Graph) (root : System.FilePath) :
    IO Graph := do
  let work := modulesNeedingSteps g
  if work.isEmpty then
    return g
  let exe ← IO.appPath
  IO.FS.withTempDir fun tmpDir => do
    let basePath := tmpDir / "base.json"
    IO.FS.writeFile basePath (graphToJsonText g)
    let mut extra : Array Node := #[]
    let mut idx := 0
    for w in work do
      let outFile := tmpDir / s!"steps-{idx}.json"
      idx := idx + 1
      try
        let res ← IO.Process.output {
          cmd := exe.toString
          args := #[
            "--steps-module", root.toString, w.moduleName,
            "--file", w.relFile, "--base", basePath.toString, "--out", outFile.toString
          ]
        }
        if res.exitCode == 0 then
          let text ← IO.FS.readFile outFile
          match parseNodesJsonText text with
          | .ok nodes => extra := extra ++ nodes
          | .error e =>
            IO.eprintln s!"proofzoom: warning: could not merge proof steps for module {w.moduleName}: {e}"
        else
          let detail := res.stderr.trimAscii.toString
          IO.eprintln s!"proofzoom: warning: step extraction failed for module {w.moduleName}; keeping declaration-level graph ({detail})"
      catch e =>
        IO.eprintln s!"proofzoom: warning: step extraction failed for module {w.moduleName}; keeping declaration-level graph ({e.toString})"
    let nodes := mergeStepNodes g.nodes extra
    return { g with nodes := nodes }

private unsafe def runStepsModule (a : StepsModuleArgs) : IO UInt32 := do
  initProjectSearchPath a.projectRoot
  let baseText ← IO.FS.readFile a.base
  let nodes ← match parseGraphNodesJsonText baseText with
    | .ok nodes => pure nodes
    | .error e => throw <| IO.userError s!"could not read base graph for --steps-module: {e}"
  let moduleName := stringToName a.moduleName
  let steps ← InfoSteps.extractModuleSteps nodes a.projectRoot moduleName a.relFile
  IO.FS.writeFile a.out (nodesToJsonText steps)
  return 0

end ProofZoomCLI

open ProofZoomCLI

unsafe def main (args : List String) : IO UInt32 := do
  try
    if args.any (fun arg => arg == "--version" || arg == "-V") then
      IO.println s!"proofzoom {version}"
      return 0
    if args.head? == some "--steps-module" then
      let workerArgs ← match parseStepsModuleArgs args.tail! with
        | .ok a => pure a
        | .error msg =>
          IO.eprintln msg
          return 1
      return ← runStepsModule workerArgs
    let cli ← match parseArgs args with
      | .ok a => pure a
      | .error msg =>
        IO.eprintln msg
        return 1
    let root := cli.projectRoot
    let modules ← collectModules root
    if modules.isEmpty then
      throw <| IO.userError s!"no Lean modules found under {root}"
    for (modName, relFile) in modules do
      let olean := oleanPath root relFile
      if !(← olean.pathExists) then
        throw <| IO.userError s!"missing compiled module {modName} ({olean}); run `lake build` in {root} first"
    let moduleNames := modules.map (·.1)
    let moduleFiles : NameMap String := modules.foldl (fun m (n, f) => m.insert n f) {}
    let env ← loadEnvironment root moduleNames
    let target := stringToName cli.theoremName
    if (env.find? target).isNone then
      throw <| IO.userError s!"target declaration not found: {target}"
    let raw ← match buildRawGraph env moduleNames moduleFiles target with
      | .ok g => pure g
      | .error e => throw <| IO.userError e
    let toolchain ← readToolchain root
    let graph ← finalizeGraph env raw root moduleNames toolchain
    -- Streaming NDJSON is a Phase-1 `.olean`-only export: never run Phase-2
    -- per-module step workers in this mode.
    let graph ← if cli.withSteps && cli.streamDir?.isNone then
      attachStepsIsolated graph root
    else pure graph
    let graph := Analysis.analyze graph

    if cli.streamDir?.isNone && (cli.out?.isSome || cli.bundleDir?.isNone) then
      let json := graphToJsonText graph
      let gzipByPath := match cli.out? with
        | some out => out.toString.endsWith ".gz"
        | none => false
      if cli.gzip || gzipByPath then
        let gz := Gzip.gzipText json
        match cli.out? with
        | some out => IO.FS.writeBinFile out gz
        | none => (← IO.getStdout).write gz
      else
        match cli.out? with
        | some out => IO.FS.writeFile out json
        | none => IO.print json

    match cli.streamDir? with
    | some dir => Ndjson.writeStreamNdjson graph dir
    | none => pure ()
    match cli.bundleDir? with
    | some dir => Bundle.writeBundle graph dir
    | none => pure ()
    return 0
  catch e =>
    IO.eprintln s!"proofzoom: {e.toString}"
    return 1
