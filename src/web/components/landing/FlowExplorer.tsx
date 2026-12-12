import { useState, type CSSProperties } from "react";
import { Reveal } from "../../lib/motion";

/**
 * Three flows, each drawn as one line with four stops and three protocol
 * values. Every value here is read from the worker: device code length,
 * lifetime and poll interval; app session, cookie cache and magic link
 * lifetimes; webhook attempts, timeout and signature.
 */
const FLOWS = [
  {
    id: "device",
    name: "Device code",
    summary: "A CLI or desktop app signs in without a pasted token.",
    stops: [
      { actor: "Your CLI", action: "Asks Kova for a code" },
      { actor: "Kova", action: "Returns WDJB-MJHT" },
      { actor: "Browser", action: "The person approves it" },
      { actor: "Your CLI", action: "Receives its session" },
    ],
    values: [
      { figure: "8", unit: "characters", note: "In the code. No 0, O, 1 or I." },
      { figure: "10", unit: "minutes", note: "Until an unused code expires." },
      { figure: "5", unit: "seconds", note: "Between the CLI's polls." },
    ],
  },
  {
    id: "session",
    name: "App session",
    summary: "A person signs in on the hosted page and your app reads the session.",
    stops: [
      { actor: "Your app", action: "Sends them to sign in" },
      { actor: "Kova", action: "Checks the passkey or link" },
      { actor: "Kova", action: "Stores the session" },
      { actor: "Your app", action: "Reads it with the SDK" },
    ],
    values: [
      { figure: "30", unit: "days", note: "An app session lasts, renewed while in use." },
      { figure: "5", unit: "minutes", note: "A session cookie is cached before Kova checks again." },
      { figure: "10", unit: "minutes", note: "A magic link stays valid." },
    ],
  },
  {
    id: "webhook",
    name: "Webhook delivery",
    summary: "Your backend hears about Kova sign-ins and account events.",
    stops: [
      { actor: "Kova", action: "Records an event" },
      { actor: "Kova", action: "Signs the body" },
      { actor: "Your endpoint", action: "Verifies it, answers 2xx" },
      { actor: "Kova", action: "Retries a 5xx" },
    ],
    values: [
      { figure: "3", unit: "attempts", note: "With a growing wait between them." },
      { figure: "15", unit: "seconds", note: "Before one attempt times out." },
      { figure: "256", unit: "bit HMAC", note: "SHA-256 over the raw body." },
    ],
  },
] as const;

type FlowId = (typeof FLOWS)[number]["id"];

const order = (i: number): CSSProperties => ({ "--i": i }) as CSSProperties;

export function FlowExplorer() {
  const [flowId, setFlowId] = useState<FlowId>("device");
  const flow = FLOWS.find(({ id }) => id === flowId) ?? FLOWS[0];

  return (
    <Reveal variant="scope" className="home-flows" threshold={0.3}>
      <div className="home-flow-tiles" role="group" aria-label="Choose a flow">
        {FLOWS.map(({ id, name, summary }) => (
          <button key={id} type="button" className="home-flow-tile" aria-pressed={id === flowId} onClick={() => setFlowId(id)}>
            <span className="home-flow-tile-name">{name}</span>
            <span className="home-flow-tile-summary">{summary}</span>
          </button>
        ))}
      </div>
      <div className="card home-flow-card" key={flow.id} aria-live="polite">
        <div className="tile tile-lg home-flow-chart">
          <div className="home-mock-head">
            <p className="home-mock-title">{flow.name}</p>
            <span className="tag">How it runs</span>
          </div>
          <ol className="home-flow-line">
            {flow.stops.map(({ actor, action }, i) => (
              <li key={`${actor}-${action}`} className="home-flow-stop" style={order(i)}>
                <span className="home-flow-node" />
                <span className="home-flow-actor">{actor}</span>
                <span className="home-flow-action">{action}</span>
              </li>
            ))}
          </ol>
        </div>
        <dl className="home-flow-values">
          {flow.values.map(({ figure, unit, note }, i) => (
            <div key={unit + note} className="home-flow-value" style={order(i)}>
              <dt><span className="text-numeral">{figure}</span> {unit}</dt>
              <dd>{note}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Reveal>
  );
}
