import { useState, type ReactNode } from "react";
import {
  GLOSSARY_TERMS,
  LEAN_GLOSSARY,
  glossaryEntry,
  type GlossaryEntry,
} from "../graph/plain";

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_']/.test(ch);
}

function isWordTerm(term: string): boolean {
  return /^[A-Za-z_]/.test(term);
}

function matchBoundary(text: string, index: number, term: string): boolean {
  if (!isWordTerm(term)) return true;
  const before = index > 0 ? text[index - 1] : undefined;
  const after = index + term.length < text.length ? text[index + term.length] : undefined;
  return !isWordChar(before) && !isWordChar(after);
}

interface GlossaryTermProps {
  term: string;
  children?: ReactNode;
  className?: string;
}

/** Lightweight hover/click glossary popover; no portal, no external deps. */
export function GlossaryTerm({ term, children, className }: GlossaryTermProps) {
  const [open, setOpen] = useState(false);
  const entry: GlossaryEntry | undefined = glossaryEntry(term);
  if (!entry) return <>{children ?? term}</>;
  const label = children ?? term;
  return (
    <span
      className={`glossary-term ${className ?? ""} ${open ? "is-open" : ""}`}
      data-term={term}
      tabIndex={0}
      role="button"
      aria-expanded={open}
      aria-label={`Explain ${term}`}
      onClick={(event) => {
        event.stopPropagation();
        setOpen((value) => !value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          setOpen((value) => !value);
        } else if (event.key === "Escape") {
          setOpen(false);
        }
      }}
    >
      <span className="glossary-term-label">{label}</span>
      <span className="glossary-popover" role="tooltip">
        <span className="glossary-popover-term">{entry.term}</span>
        <span className="glossary-popover-meaning">{entry.meaning}</span>
      </span>
    </span>
  );
}

interface GlossaryTextProps {
  text: string;
  className?: string;
}

interface TextSegment {
  text: string;
  term?: string;
  code?: boolean;
}

function splitGlossarySegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let plainStart = 0;
  let i = 0;
  const flushPlain = (end: number) => {
    if (end > plainStart) segments.push({ text: text.slice(plainStart, end) });
  };
  while (i < text.length) {
    if (text[i] === "`") {
      const close = text.indexOf("`", i + 1);
      if (close > i) {
        flushPlain(i);
        segments.push({ text: text.slice(i + 1, close), code: true });
        i = close + 1;
        plainStart = i;
        continue;
      }
    }
    let matched: string | null = null;
    for (const term of GLOSSARY_TERMS) {
      if (!text.startsWith(term, i)) continue;
      if (!matchBoundary(text, i, term)) continue;
      matched = term;
      break;
    }
    if (matched) {
      flushPlain(i);
      segments.push({ text: matched, term: matched });
      i += matched.length;
      plainStart = i;
    } else {
      i += 1;
    }
  }
  if (plainStart < text.length) segments.push({ text: text.slice(plainStart) });
  return segments;
}

/** Renders Lean text with inline hover/click glossary terms and `code` spans. */
export function GlossaryText({ text, className }: GlossaryTextProps) {
  const segments = splitGlossarySegments(text);
  return (
    <span className={className}>
      {segments.map((segment, index) =>
        segment.code ? (
          <code key={`code:${index}`} className="plain-inline-code">
            {segment.text}
          </code>
        ) : segment.term ? (
          <GlossaryTerm key={`${segment.term}:${index}`} term={segment.term}>
            {segment.text}
          </GlossaryTerm>
        ) : (
          <span key={`text:${index}`}>{segment.text}</span>
        ),
      )}
    </span>
  );
}

interface GlossaryChipsProps {
  terms?: readonly string[];
  className?: string;
}

/** Compact row of glossary chips for plain summaries and Story Mode cards. */
export function GlossaryChips({ terms, className }: GlossaryChipsProps) {
  const list = (terms === undefined ? Object.keys(LEAN_GLOSSARY) : terms).filter(
    (term) => term in LEAN_GLOSSARY,
  );
  if (list.length === 0) return null;
  return (
    <div className={`glossary-chip-row ${className ?? ""}`}>
      <span className="glossary-chip-label">Glossary</span>
      {list.map((term) => (
        <GlossaryTerm key={term} term={term} className="glossary-chip">
          {term}
        </GlossaryTerm>
      ))}
    </div>
  );
}
