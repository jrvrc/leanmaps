import Lean
import LeanMaps

open Lean LeanMaps

namespace LeanMapsCLI

structure CliArgs where
  projectRoot : System.FilePath
  theoremName : String
  out?        : Option System.FilePath
  withSteps   : Bool
  gzip        : Bool

def version : String := "0.3.0"

def usage : String :=
  "usage: leanmaps <project-root> <TheoremName> [--out <file>] [--gzip] [--with-steps|--no-steps]\n       leanmaps --version\n\nAn --out path ending in .gz emits deterministic gzip; --gzip forces it for other paths."

private def parseArgs (args : List String) : Except String CliArgs :=
  let rec loop (pos : List String) (out? : Option System.FilePath) (withSteps : Bool)
      (gzip : Bool) : List String → Except String CliArgs
    | [] =>
      match pos.reverse, out? with
      | [root, thm], none =>
        .ok { projectRoot := root, theoremName := thm, out? := none, withSteps := withSteps, gzip := gzip }
      | [root, thm], some out =>
        .ok { projectRoot := root, theoremName := thm, out? := some out, withSteps := withSteps, gzip := gzip }
      | _, _ => .error usage
    | "--out" :: rest =>
      match rest with
      | out :: rest' => loop pos (some out) withSteps gzip rest'
      | [] => .error "--out requires a file path"
    | "--with-steps" :: rest => loop pos out? true gzip rest
    | "--no-steps" :: rest => loop pos out? false gzip rest
    | "--gzip" :: rest => loop pos out? withSteps true rest
    | "--help" :: _ | "-h" :: _ => .error usage
    | arg :: rest => loop (arg :: pos) out? withSteps gzip rest
  loop [] none true false args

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

private unsafe def loadEnvironment (root : System.FilePath)
    (moduleNames : Array Name) : IO Environment := do
  let libDir := root / ".lake" / "build" / "lib" / "lean"
  let packageLibDirs ← collectPackageLibDirs root
  let sysroot ← Lean.findSysroot
  Lean.initSearchPath sysroot (libDir :: packageLibDirs.toList)
  Lean.enableInitializersExecution
  let imports := moduleNames.map fun m => ({ module := m : Import })
  Lean.importModules imports {} (leakEnv := true) (loadExts := true) (level := .private)

end LeanMapsCLI

open LeanMapsCLI

unsafe def main (args : List String) : IO UInt32 := do
  try
    if args.any (fun arg => arg == "--version" || arg == "-V") then
      IO.println s!"leanmaps {version}"
      return 0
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
    let graph ← if cli.withSteps then
      Lean.enableInitializersExecution
      InfoSteps.attachSteps graph root
    else pure graph
    let graph := Analysis.analyze graph
    let json := (graphToJson graph).pretty ++ "\n"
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
    return 0
  catch e =>
    IO.eprintln s!"leanmaps: {e.toString}"
    return 1
