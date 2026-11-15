import { readFileSync } from 'node:fs';
import { fixtureRoot } from './m1-corpus.mjs';

export const securitySpec = JSON.parse(readFileSync(new URL('security-cases.json', fixtureRoot)));
export const contextUrl = 'https://context.example.invalid/current';
export function securitySession(states = [{ entries: [{ url: contextUrl, title: 'Synthetic current' }], index: 1 }]) {
  return { version: ['sessionrestore', 1], windows: [], savedGroups: [{
    id: 'security-fixture', name: 'Synthetic security', color: 'blue', collapsed: false,
    tabs: states.map(state => ({ state: structuredClone(state) })),
  }] };
}
export function contextSession(value) {
  const session = securitySession();
  session.savedGroups[0].tabs[0].state.userContextId = structuredClone(value);
  return session;
}
export function windowAmplificationSession() {
  return { ...securitySession(), windows: Array(securitySpec.amplification.windowCandidates).fill(null) };
}
