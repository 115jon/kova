import { ChevronDown } from "lucide-react";
import { useState } from "react";

export interface FaqItem {
  question: string;
  answer: string;
}

/** Cream rows that open one at a time. The answer's height animates through grid rows. */
export function Faq({ items }: { items: readonly FaqItem[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="home-faq">
      {items.map(({ question, answer }, i) => {
        const isOpen = open === i;
        return (
          <div className="home-faq-item" key={question} data-open={isOpen || undefined}>
            <h3>
              <button
                type="button"
                className="home-faq-q"
                id={`home-faq-q-${i}`}
                aria-expanded={isOpen}
                aria-controls={`home-faq-a-${i}`}
                onClick={() => setOpen(isOpen ? null : i)}
              >
                {question}
                <ChevronDown aria-hidden="true" />
              </button>
            </h3>
            <div className="home-faq-a" id={`home-faq-a-${i}`} role="region" aria-labelledby={`home-faq-q-${i}`} inert={!isOpen}>
              <div><p>{answer}</p></div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
