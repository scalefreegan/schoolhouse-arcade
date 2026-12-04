import { createContext, useContext } from "react";
import type { ArcadeSummary } from "../shared/wire.ts";

// Past the door (AuthGate), with sign-in on: the grown-up's arcades, the one
// this device acts in, and switching. Null with sign-in off (the Mac at home).

export interface Signed {
  arcades: ArcadeSummary[];
  arcade: ArcadeSummary;
  /** Act in another of their arcades (the title screen, Grown-ups). */
  switchTo: (id: string) => void;
  /** Ask the server again (the arcade was renamed). */
  reload: () => void;
}

export const SignedContext = createContext<Signed | null>(null);

export function useSigned(): Signed | null {
  return useContext(SignedContext);
}
