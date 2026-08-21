import { DECKS, deckName, type CardValue, type DeckName } from "@pokerface/shared";

const LABELS: Record<DeckName, string> = {
  fibonacci: "Fibonacci",
  tshirt: "T-shirt",
};

/** Segmented control to choose a deck preset. */
export function DeckPicker({
  value,
  onChange,
}: {
  value: CardValue[];
  onChange: (deck: CardValue[]) => void;
}) {
  const current = deckName(value);
  return (
    <div className="deck-picker" role="group" aria-label="Card deck">
      {(Object.keys(DECKS) as DeckName[]).map((name) => (
        <button
          key={name}
          type="button"
          className={current === name ? "active" : ""}
          onClick={() => onChange([...DECKS[name]])}
        >
          {LABELS[name]}
          <span className="deck-preview">{DECKS[name].slice(0, 4).join(" ")}…</span>
        </button>
      ))}
    </div>
  );
}
