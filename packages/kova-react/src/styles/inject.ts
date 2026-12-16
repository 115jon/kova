/**
 * CSS custom-property injection.
 *
 * The provider writes a `<style id="ra-vars">` tag into `<head>` that maps
 * AppearanceVariables to CSS custom properties on `:root`. The components'
 * structural styles go in a separate `<style id="ra-base">`, injected once by
 * the first component that renders, so an app that only uses the hooks never
 * ships or injects them. Components reference the tokens via `var(--ra-*)`.
 */

import { useInsertionEffect } from "react";
import type { AppearanceVariables } from "../types";

// Stable map between appearance keys and CSS property names
const VAR_MAP: Record<keyof AppearanceVariables, string> = {
  colorPrimary: "--ra-color-primary",
  colorPrimaryHover: "--ra-color-primary-hover",
  colorBackground: "--ra-color-bg",
  colorSurface: "--ra-color-surface",
  colorSurfaceRaised: "--ra-color-surface-raised",
  colorText: "--ra-color-text",
  colorTextSecondary: "--ra-color-text-secondary",
  colorTextTertiary: "--ra-color-text-tertiary",
  colorBorder: "--ra-color-border",
  colorBorderStrong: "--ra-color-border-strong",
  colorError: "--ra-color-error",
  colorSuccess: "--ra-color-success",
  colorWarning: "--ra-color-warning",
  shadow: "--ra-shadow",
  borderRadius: "--ra-radius",
  borderRadiusSm: "--ra-radius-sm",
  fontFamily: "--ra-font",
  fontFamilyMono: "--ra-font-mono",
  fontSize: "--ra-font-size",
};

/**
 * Injects (or replaces) a `<style>` tag with CSS custom properties
 * derived from the appearance variables map.
 *
 * @param vars   Merged appearance variables.
 * @param prevId ID attribute of the previous style tag (to remove it).
 * @returns      The ID of the newly injected style tag.
 */
export function injectAppearanceVars(
  vars: Required<AppearanceVariables>,
  prevId: string | null,
): string {
  if (typeof document === "undefined") return "ra-vars"; // SSR guard

  // Remove previous injection to avoid stacking duplicate rules
  if (prevId) {
    document.getElementById(prevId)?.remove();
  }

  const id = "ra-vars";

  const declarations = (
    Object.entries(vars) as Array<[keyof AppearanceVariables, string]>
  )
    .map(([key, value]) => `  ${VAR_MAP[key]}: ${value};`)
    .join("\n");

  const css = `:root {
${declarations}
}`;

  const el = document.createElement("style");
  el.id = id;
  el.textContent = css;
  document.head.appendChild(el);

  return id;
}

// They use only var(--ra-*) tokens — never hardcoded colours.
const BASE_CSS = `
/* ── @kova/react base styles ─────────────────────────────────── */
[data-ra-root] {
  font-family: var(--ra-font);
  font-size: var(--ra-font-size);
  line-height: 1.5;
  color: var(--ra-color-text);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  box-sizing: border-box;
}
[data-ra-root] *, [data-ra-root] *::before, [data-ra-root] *::after {
  box-sizing: inherit;
}

/* Card: enters once, 300ms ease-out. */
[data-ra-element="card"] {
  background: var(--ra-color-surface);
  border: 1px solid var(--ra-color-border);
  border-radius: var(--ra-radius);
  box-shadow: var(--ra-shadow);
  overflow: hidden;
  width: 100%;
  max-width: 400px;
  margin: 0 auto;
  transition: opacity 300ms cubic-bezier(0.23, 1, 0.32, 1), transform 300ms cubic-bezier(0.23, 1, 0.32, 1);
}
@starting-style {
  [data-ra-element="card"] { opacity: 0; transform: translateY(8px); }
}

/* Card sections */
[data-ra-element="cardHeader"] {
  padding: 32px 28px 0;
  text-align: center;
}
[data-ra-element="appLogo"] {
  width: 48px;
  height: 48px;
  object-fit: contain;
  border-radius: 12px;
  display: block;
  margin: 0 auto 16px;
}
[data-ra-element="cardBody"] {
  padding: 24px 28px;
}
[data-ra-element="cardFooter"] {
  padding: 0 28px 24px;
  text-align: center;
  font-size: 14px;
}

[data-ra-element="cardTitle"] {
  font-family: var(--ra-font);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.25;
  color: var(--ra-color-text);
  margin: 0;
  overflow-wrap: anywhere;
  text-wrap: balance;
}
[data-ra-element="cardSubtitle"] {
  font-size: 15px;
  line-height: 1.5;
  color: var(--ra-color-text-secondary);
  margin: 6px 0 0;
  text-wrap: pretty;
}

/* Tabs: underline, no animated indicator (switching is instant). */
[data-ra-element="tabsRoot"] {
  display: flex;
  gap: 2px;
  border-bottom: 1px solid var(--ra-color-border);
  margin-bottom: 20px;
}
[data-ra-element="tab"] {
  flex: 1;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  padding: 10px 12px;
  cursor: pointer;
  font-family: var(--ra-font);
  font-size: 14px;
  font-weight: 500;
  color: var(--ra-color-text-tertiary);
  transition: color 150ms ease;
  white-space: nowrap;
}
[data-ra-element="tab"][aria-selected="true"] {
  color: var(--ra-color-text);
  border-bottom-color: var(--ra-color-primary);
}

/* Form fields */
[data-ra-element="formField"] {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 16px;
}
[data-ra-element="formFieldLabel"] {
  font-family: var(--ra-font);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ra-color-text-secondary);
}
[data-ra-element="formFieldInput"] {
  width: 100%;
  height: 44px;
  background: var(--ra-color-surface-raised);
  border: 1px solid var(--ra-color-border);
  border-radius: var(--ra-radius-sm);
  font-family: var(--ra-font);
  font-size: var(--ra-font-size);
  color: var(--ra-color-text);
  padding: 0 16px;
  outline: none;
  transition: border-color 150ms ease;
}
[data-ra-element="formFieldInput"]::placeholder {
  color: var(--ra-color-text-tertiary);
  opacity: 1;
}
[data-ra-element="formFieldInput"]:focus {
  border-color: var(--ra-color-primary);
}
[data-ra-element="formFieldInput"][aria-invalid="true"] {
  border-color: var(--ra-color-error);
}
[data-ra-element="formFieldInput"]:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
[data-ra-element="formFieldError"] {
  font-size: 13px;
  line-height: 1.4;
  color: var(--ra-color-error);
  display: flex;
  align-items: center;
  gap: 6px;
}

/* Submit button */
[data-ra-element="formSubmitButton"] {
  width: 100%;
  height: 44px;
  background: var(--ra-color-primary);
  color: #fff;
  border: none;
  border-radius: var(--ra-radius-sm);
  padding: 0 16px;
  font-family: var(--ra-font);
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 150ms ease, opacity 150ms ease, transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 4px;
}
[data-ra-element="formSubmitButton"]:active:not(:disabled) {
  transform: scale(0.98);
}
[data-ra-element="formSubmitButton"]:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
[data-ra-element="formSubmitButton"][aria-busy="true"] {
  cursor: progress;
}

/* Social buttons */
[data-ra-element="socialButtonsRoot"] {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 20px;
}
[data-ra-element="socialButton"] {
  width: 100%;
  height: 44px;
  background: var(--ra-color-surface-raised);
  border: 1px solid var(--ra-color-border);
  border-radius: var(--ra-radius-sm);
  padding: 0 16px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-family: var(--ra-font);
  font-size: 15px;
  font-weight: 500;
  color: var(--ra-color-text);
  transition: border-color 150ms ease, transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
}
[data-ra-element="socialButton"] svg { width: 18px; height: 18px; flex-shrink: 0; }
[data-ra-element="socialButton"]:active:not(:disabled) {
  transform: scale(0.98);
}
[data-ra-element="socialButton"]:disabled {
  cursor: progress;
  opacity: 0.6;
}

/* One focus ring for every control, in the app's own primary. */
[data-ra-root] :is(button, a, input, [role="tab"]):focus-visible {
  outline: 2px solid var(--ra-color-primary);
  outline-offset: 2px;
}

/* Divider */
[data-ra-element="dividerRow"] {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 20px 0;
}
[data-ra-element="dividerLine"] {
  flex: 1;
  height: 1px;
  background: var(--ra-color-border);
}
[data-ra-element="dividerText"] {
  font-family: var(--ra-font);
  font-size: 13px;
  color: var(--ra-color-text-tertiary);
  white-space: nowrap;
  user-select: none;
}

/* Footer link */
[data-ra-element="cardFooter"] a,
[data-ra-element="cardFooter"] button {
  font-family: var(--ra-font);
  font-size: 14px;
  font-weight: 500;
  color: var(--ra-color-text-secondary);
  background: none;
  border: none;
  cursor: pointer;
  text-decoration: none;
  transition: color 150ms ease;
}
[data-ra-footer-badges] {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
[data-ra-footer-badges]:not(:empty) {
  margin-top: 16px;
}
[data-ra-element="cardFooter"] > [data-ra-footer-badges]:first-child {
  margin-top: 0;
}

/* Branding + development badges */
[data-ra-element="cardFooter"] [data-ra-element="brandingBadge"] {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 400;
  color: var(--ra-color-text-tertiary);
  opacity: 0.8;
  transition: opacity 150ms ease;
}
[data-ra-element="devModeBadge"] {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  padding-top: 10px;
  border-top: 1px dashed var(--ra-color-border-strong);
  font-size: 12px;
  font-weight: 500;
  color: var(--ra-color-warning);
}
[data-ra-dev-dot] {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex-shrink: 0;
}

/* Alert banner: the icon carries the status colour, the text stays legible. */
[data-ra-element="alertBanner"] {
  border-radius: min(var(--ra-radius-sm), 12px);
  border: 1px solid transparent;
  padding: 12px 14px;
  font-size: 14px;
  line-height: 1.5;
  margin-bottom: 16px;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  color: var(--ra-color-text);
  overflow-wrap: anywhere;
  text-align: left;
}
[data-ra-element="alertBanner"] [data-ra-alert-icon] {
  flex-shrink: 0;
  margin-top: 2px;
}
[data-ra-element="alertBanner"][data-variant="error"] {
  background: color-mix(in srgb, var(--ra-color-error) 10%, transparent);
  border-color: color-mix(in srgb, var(--ra-color-error) 24%, transparent);
}
[data-ra-element="alertBanner"][data-variant="error"] [data-ra-alert-icon] { color: var(--ra-color-error); }
[data-ra-element="alertBanner"][data-variant="success"] {
  background: color-mix(in srgb, var(--ra-color-success) 10%, transparent);
  border-color: color-mix(in srgb, var(--ra-color-success) 24%, transparent);
}
[data-ra-element="alertBanner"][data-variant="success"] [data-ra-alert-icon] { color: var(--ra-color-success); }
[data-ra-element="alertBanner"][data-variant="info"] {
  background: color-mix(in srgb, var(--ra-color-primary) 10%, transparent);
  border-color: color-mix(in srgb, var(--ra-color-primary) 24%, transparent);
}
[data-ra-element="alertBanner"][data-variant="info"] [data-ra-alert-icon] { color: var(--ra-color-primary); }

/* Rate-limit banner */
[data-ra-element="rateLimitBanner"] {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0 0 16px;
  padding: 12px 14px;
  border-radius: min(var(--ra-radius-sm), 12px);
  border: 1px solid color-mix(in srgb, var(--ra-color-error) 32%, transparent);
  background: color-mix(in srgb, var(--ra-color-error) 10%, var(--ra-color-surface));
  font-family: var(--ra-font);
}
[data-ra-rate-limit-row] {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ra-color-error);
}
[data-ra-rate-limit-row] svg { flex-shrink: 0; }
[data-ra-rate-limit-track] {
  height: 3px;
  border-radius: 999px;
  overflow: hidden;
  background: color-mix(in srgb, var(--ra-color-error) 20%, var(--ra-color-border));
}
[data-ra-rate-limit-fill] {
  height: 100%;
  width: 100%;
  border-radius: 999px;
  background: var(--ra-color-error);
  transform-origin: left center;
  transition: transform 200ms linear;
}

/* UserButton */
[data-ra-element="userButtonTrigger"] {
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--ra-radius-sm);
  padding: 4px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  transition: background-color 150ms ease, border-color 150ms ease;
}
[data-ra-element="userButtonMenu"] {
  position: absolute;
  z-index: 9999;
  min-width: 220px;
  background: var(--ra-color-surface);
  border: 1px solid var(--ra-color-border-strong);
  border-radius: min(calc(var(--ra-radius-sm) + 4px), 16px);
  box-shadow: 0 4px 10px rgba(0,0,0,0.25), 0 16px 40px rgba(0,0,0,0.35);
  padding: 4px;
  overflow: hidden;
  transform-origin: top right;
  transition: opacity 180ms cubic-bezier(0.23, 1, 0.32, 1), transform 180ms cubic-bezier(0.23, 1, 0.32, 1);
}
@starting-style {
  [data-ra-element="userButtonMenu"] { opacity: 0; transform: scale(0.96); }
}
[data-ra-element="userButtonMenuItem"] {
  width: 100%;
  min-height: 36px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  background: transparent;
  border: none;
  border-radius: 8px;
  cursor: pointer;
  font-family: var(--ra-font);
  font-size: 14px;
  color: var(--ra-color-text-secondary);
  transition: background-color 100ms ease, color 100ms ease;
  text-align: left;
}

/* UserSecurity: sessions + activity. Quiet rows, one accent per state. */
[data-ra-element="userSecurity"] {
  display: flex;
  flex-direction: column;
  gap: 20px;
  font-family: var(--ra-font);
}
[data-ra-security-list] {
  list-style: none;
  margin: 0;
  padding: 0;
}
[data-ra-element="userSecuritySessionItem"],
[data-ra-element="userSecurityActivityItem"] {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 0;
  border-top: 1px solid var(--ra-color-border);
  outline: none;
}
[data-ra-security-list] > :first-child { border-top: none; }
[data-ra-element="userSecurityActivityItem"] { align-items: flex-start; }
[data-ra-security-title] {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  margin: 0;
  font-size: 0.8rem;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ra-color-text);
  overflow-wrap: anywhere;
}
[data-ra-security-meta] {
  margin: 2px 0 0;
  font-size: 0.75rem;
  line-height: 1.4;
  color: var(--ra-color-text-tertiary);
  overflow-wrap: anywhere;
}
[data-ra-security-action] { flex: 1; min-width: 0; }
[data-ra-security-time] {
  font-size: 0.75rem;
  font-weight: 400;
  color: var(--ra-color-text-tertiary);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
[data-ra-security-dot] {
  width: 6px;
  height: 6px;
  margin-top: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--ra-color-border-strong);
}
[data-ra-element="userSecurityActivityItem"][data-failed="true"] [data-ra-security-dot] {
  background: color-mix(in srgb, var(--ra-color-error) 70%, transparent);
}
[data-ra-element="userSecurityActivityItem"][data-failed="true"] [data-ra-security-action] {
  color: color-mix(in srgb, var(--ra-color-error) 70%, var(--ra-color-text));
}
[data-ra-element="userSecurityBadge"] {
  display: inline-flex;
  align-items: center;
  padding: 0 6px;
  border: 1px solid var(--ra-color-border);
  border-radius: 999px;
  font-size: 0.6875rem;
  font-weight: 500;
  line-height: 1.6;
  color: var(--ra-color-text-secondary);
  white-space: nowrap;
}
[data-ra-element="userSecurityBadge"][data-tone="primary"] {
  border-color: color-mix(in srgb, var(--ra-color-primary) 35%, transparent);
  color: var(--ra-color-primary);
}
[data-ra-security-footer] {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--ra-color-border);
}
[data-ra-element="userSecurityButton"],
[data-ra-in-app-copy] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding: 4px 10px;
  flex-shrink: 0;
  border-radius: var(--ra-radius-sm, 5px);
  border: 1px solid var(--ra-color-border-strong);
  background: transparent;
  color: var(--ra-color-text-secondary);
  font-family: var(--ra-font);
  font-size: 0.75rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 100ms ease, color 100ms ease, border-color 100ms ease, opacity 150ms ease;
}
[data-ra-element="userSecurityButton"][data-destructive="true"] { color: var(--ra-color-error); }
[data-ra-element="userSecurityButton"]:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
[data-ra-element="userSecurityButton"][aria-busy="true"] { cursor: progress; }
[data-ra-root] [data-ra-element="userSecurity"] h3:focus-visible,
[data-ra-element="userSecurityActivityItem"]:focus-visible {
  outline: 2px solid var(--ra-color-primary);
  outline-offset: 2px;
}

/* In-app browser notice above the SignIn / SignUp form. */
[data-ra-element="inAppBrowserNotice"] {
  position: relative;
  margin-bottom: 16px;
  padding: 12px 40px 12px 14px;
  border-radius: min(var(--ra-radius-sm), 12px);
  border: 1px solid color-mix(in srgb, var(--ra-color-primary) 24%, transparent);
  background: color-mix(in srgb, var(--ra-color-primary) 8%, transparent);
  font-size: 14px;
  line-height: 1.5;
  color: var(--ra-color-text);
  text-align: left;
}
[data-ra-element="inAppBrowserNotice"] p { margin: 0; text-wrap: pretty; }
[data-ra-in-app-actions] {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  margin-top: 10px;
}
[data-ra-in-app-status] {
  font-size: 13px;
  color: var(--ra-color-success);
}
[data-ra-in-app-dismiss] {
  position: absolute;
  top: 6px;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: var(--ra-radius-sm, 5px);
  background: transparent;
  color: var(--ra-color-text-tertiary);
  cursor: pointer;
}
[data-ra-in-app-url] {
  width: 100%;
  height: 36px;
  margin-top: 8px;
  padding: 0 10px;
  border: 1px solid var(--ra-color-border);
  border-radius: var(--ra-radius-sm);
  background: var(--ra-color-surface-raised);
  font-family: var(--ra-font-mono, var(--ra-font));
  font-size: 13px;
  color: var(--ra-color-text);
}

@media (hover: hover) and (pointer: fine) {
  [data-ra-element="userSecurityButton"]:hover:not(:disabled),
  [data-ra-in-app-copy]:hover {
    background: color-mix(in srgb, var(--ra-color-text) 6%, transparent);
    color: var(--ra-color-text);
  }
  [data-ra-element="userSecurityButton"][data-destructive="true"]:hover:not(:disabled) {
    background: color-mix(in srgb, var(--ra-color-error) 10%, transparent);
    color: var(--ra-color-error);
  }
  [data-ra-in-app-dismiss]:hover { color: var(--ra-color-text); }
}
@media (pointer: coarse) {
  [data-ra-element="userSecurityButton"],
  [data-ra-in-app-copy] { min-height: 40px; }
  [data-ra-in-app-dismiss] { width: 40px; height: 40px; top: 2px; right: 2px; }
}

@media (hover: hover) and (pointer: fine) {
  [data-ra-element="tab"]:hover { color: var(--ra-color-text); }
  [data-ra-element="formSubmitButton"]:hover:not(:disabled) { background: var(--ra-color-primary-hover); }
  [data-ra-element="socialButton"]:hover:not(:disabled) { border-color: var(--ra-color-border-strong); }
  [data-ra-element="cardFooter"] a:hover,
  [data-ra-element="cardFooter"] button:hover { color: var(--ra-color-text); }
  [data-ra-element="cardFooter"] [data-ra-element="brandingBadge"]:hover { opacity: 1; }
  [data-ra-element="userButtonTrigger"]:hover {
    background: color-mix(in srgb, var(--ra-color-text) 6%, transparent);
    border-color: var(--ra-color-border);
  }
  [data-ra-element="userButtonMenuItem"]:hover {
    background: color-mix(in srgb, var(--ra-color-text) 6%, transparent);
    color: var(--ra-color-text);
  }
  [data-ra-element="userButtonMenuItem"][data-destructive="true"]:hover {
    background: color-mix(in srgb, var(--ra-color-error) 12%, transparent);
    color: var(--ra-color-error);
  }
}

/* Pending: a band of light sweeps across the control that is working. */
@keyframes ra-sweep { from { transform: translateX(-100%); } to { transform: translateX(200%); } }
@keyframes ra-shimmer { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
@keyframes ra-slide-band { from { transform: translateX(-100%); } to { transform: translateX(300%); } }
[data-ra-element="formSubmitButton"][aria-busy="true"],
[data-ra-element="connectedAccountsConnectButton"][aria-busy="true"],
[data-ra-element="orgSwitcherOrgItem"][aria-busy="true"],
[data-ra-element="userButtonTrigger"][aria-busy="true"],
[data-ra-element="userButtonMenuItem"][aria-busy="true"],
[data-ra-element="userSecurityButton"][aria-busy="true"] {
  position: relative;
  overflow: hidden;
  cursor: progress;
}
[data-ra-element="formSubmitButton"][aria-busy="true"]:disabled { opacity: 1; }
[data-ra-element="formSubmitButton"][aria-busy="true"]::after,
[data-ra-element="connectedAccountsConnectButton"][aria-busy="true"]::after,
[data-ra-element="orgSwitcherOrgItem"][aria-busy="true"]::after,
[data-ra-element="userButtonTrigger"][aria-busy="true"]::after,
[data-ra-element="userButtonMenuItem"][aria-busy="true"]::after,
[data-ra-element="userSecurityButton"][aria-busy="true"]::after {
  content: "";
  position: absolute;
  inset: 0 auto 0 0;
  width: 50%;
  pointer-events: none;
  background: linear-gradient(100deg, transparent, color-mix(in srgb, currentColor 20%, transparent), transparent);
  animation: ra-sweep 1.2s ease-in-out infinite;
}

/* Progress: a 2px indeterminate bar. */
[data-ra-element="progress"] {
  display: block;
  position: relative;
  overflow: hidden;
  width: 100%;
  height: 2px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ra-color-primary) 15%, transparent);
}
[data-ra-element="progress"]::after {
  content: "";
  position: absolute;
  inset: 0 auto 0 0;
  width: 33.333%;
  border-radius: inherit;
  background: var(--ra-color-primary);
  animation: ra-slide-band 1.4s ease-in-out infinite;
}

/* Skeleton: a calm shimmer over a flat block. */
[data-ra-element="skeleton"] {
  position: relative;
  overflow: hidden;
  display: block;
  border-radius: var(--ra-radius-sm);
  background: var(--ra-color-surface-raised);
}
[data-ra-element="skeleton"]::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(100deg, transparent 20%, color-mix(in srgb, var(--ra-color-text) 9%, transparent) 50%, transparent 80%);
  animation: ra-shimmer 1.6s ease-in-out infinite;
}

@media (max-width: 479px) {
  [data-ra-element="cardHeader"] { padding: 28px 20px 0; }
  [data-ra-element="cardBody"] { padding: 22px 20px; }
  [data-ra-element="cardFooter"] { padding: 0 20px 20px; }
  /* 16px stops iOS from zooming into the field. */
  [data-ra-element="formFieldInput"],
  [data-ra-in-app-url] { font-size: 16px; }
}

@media (prefers-reduced-motion: reduce) {
  [data-ra-element="card"],
  [data-ra-element="userButtonMenu"] { transition: opacity 120ms ease; }
  @starting-style {
    [data-ra-element="card"],
    [data-ra-element="userButtonMenu"] { transform: none; }
  }
  [data-ra-element="formSubmitButton"]:active:not(:disabled),
  [data-ra-element="socialButton"]:active:not(:disabled) { transform: none; }
  /* Loading: flat blocks and static fills. */
  [data-ra-element="skeleton"]::after { animation: none; display: none; }
  [data-ra-element="formSubmitButton"][aria-busy="true"]::after,
  [data-ra-element="connectedAccountsConnectButton"][aria-busy="true"]::after,
  [data-ra-element="orgSwitcherOrgItem"][aria-busy="true"]::after,
  [data-ra-element="userButtonTrigger"][aria-busy="true"]::after,
  [data-ra-element="userButtonMenuItem"][aria-busy="true"]::after,
  [data-ra-element="userSecurityButton"][aria-busy="true"]::after { animation: none; display: none; }
  [data-ra-element="formSubmitButton"][aria-busy="true"],
  [data-ra-element="connectedAccountsConnectButton"][aria-busy="true"],
  [data-ra-element="orgSwitcherOrgItem"][aria-busy="true"],
  [data-ra-element="userButtonTrigger"][aria-busy="true"],
  [data-ra-element="userButtonMenuItem"][aria-busy="true"],
  [data-ra-element="formSubmitButton"][aria-busy="true"]:disabled { opacity: 0.72; }
  [data-ra-element="progress"]::after { animation: none; transform: none; width: 40%; }
}
`.trim();

const BASE_ID = "ra-base";

/** Adds the components' structural stylesheet to `<head>`, once per document. */
function ensureBaseStyles(): void {
  if (typeof document === "undefined" || document.getElementById(BASE_ID)) return;
  const el = document.createElement("style");
  el.id = BASE_ID;
  el.textContent = BASE_CSS;
  document.head.appendChild(el);
}

/** Every SDK component calls this so its styles exist before it paints. */
export function useKovaBaseStyles(): void {
  useInsertionEffect(ensureBaseStyles, []);
}
