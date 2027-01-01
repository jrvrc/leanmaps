import type { StoryWalkthrough } from "../graph/story";
import { GlossaryChips, GlossaryText } from "./GlossaryTerm";
import { ProofShapeDiagram, TrustTrafficLight } from "./ProofShapeDiagram";

interface StoryBarProps {
  walkthrough: StoryWalkthrough;
  index: number;
  onPrev: () => void;
  onNext: () => void;
  onGoTo: (index: number) => void;
  onExit: () => void;
}

export function StoryBar({
  walkthrough,
  index,
  onPrev,
  onNext,
  onGoTo,
  onExit,
}: StoryBarProps) {
  const stops = walkthrough.stops;
  const safeIndex = Math.min(Math.max(0, index), Math.max(0, stops.length - 1));
  const stop = stops[safeIndex];
  if (!stop) {
    return (
      <div className="story-bar" role="region" aria-label="Story Mode">
        <div className="story-bar-empty">
          <span>Story Mode has no stops for this graph.</span>
          <button type="button" className="story-button" onClick={onExit}>
            Exit
          </button>
        </div>
      </div>
    );
  }
  const isFirst = safeIndex === 0;
  const isLast = safeIndex === stops.length - 1;
  return (
    <div
      className="story-bar"
      role="region"
      aria-label="Story Mode guided walkthrough"
      title="Simplified for reading — exact Lean shown below / on toggle"
    >
      <div className="story-bar-top">
        <div className="story-bar-kicker">
          <span className="story-badge">Story</span>
          <span className="story-stop-title">{stop.title}</span>
          <span className="story-stop-subtitle" title={stop.subtitle}>
            {stop.subtitle}
          </span>
        </div>
        <div className="story-bar-progress">
          <span className="story-count" aria-live="polite">
            {safeIndex + 1} / {stops.length}
          </span>
          <div className="story-dots" role="tablist" aria-label="Story stops">
            {stops.map((item, dotIndex) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={dotIndex === safeIndex}
                aria-label={`Stop ${dotIndex + 1}: ${item.title}`}
                title={`${dotIndex + 1}. ${item.title}`}
                className={`story-dot ${dotIndex === safeIndex ? "is-active" : ""} ${
                  dotIndex < safeIndex ? "is-visited" : ""
                }`}
                onClick={() => onGoTo(dotIndex)}
              />
            ))}
          </div>
          <button
            type="button"
            className="story-button story-exit"
            title="Exit Story Mode (Esc)"
            onClick={onExit}
          >
            Exit
          </button>
        </div>
      </div>

      <div className="story-bar-body">
        <div className="story-copy">
          <p className="story-plain-text">
            <GlossaryText text={stop.body} />
          </p>
          {stop.bulletPoints.length > 0 ? (
            <ul className="story-bullets">
              {stop.bulletPoints.map((line, lineIndex) => (
                <li key={`${stop.id}:bullet:${lineIndex}`}>
                  <GlossaryText text={line} />
                </li>
              ))}
            </ul>
          ) : null}
          {stop.condensedNote ? (
            <div className="story-condensed-note">{stop.condensedNote}</div>
          ) : null}
        </div>
        <div className="story-meta">
          <div className={`story-trust tone-${stop.trust.tone}`}>
            <TrustTrafficLight trust={stop.trust} compact />
            <span>
              <GlossaryText text={stop.trust.verified ? stop.trust.headline : stop.trust.text} />
            </span>
          </div>
          {stop.shape ? (
            <div className="story-shape">
              <ProofShapeDiagram kind={stop.shape.kind} compact label={stop.shape.label} />
              <div>
                <div className="story-shape-title">{stop.shape.label}</div>
                <div className="story-shape-description">{stop.shape.description}</div>
              </div>
            </div>
          ) : null}
          {stop.glossary.length > 0 ? (
            <GlossaryChips terms={stop.glossary.slice(0, 8)} className="story-glossary" />
          ) : null}
        </div>
      </div>

      <div className="story-bar-controls">
        <button
          type="button"
          className="story-button"
          disabled={isFirst}
          title="Previous stop (←)"
          onClick={onPrev}
        >
          ◀ Prev
        </button>
        <button
          type="button"
          className="story-button primary"
          disabled={isLast}
          title="Next stop (→)"
          onClick={onNext}
        >
          Next ▶
        </button>
        <span className="story-keyboard-hint">← / → to move · Esc to exit</span>
      </div>
    </div>
  );
}
