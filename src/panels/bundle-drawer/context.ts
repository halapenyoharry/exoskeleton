import { createContext } from "react";
import type { BundleDrawerDriver } from "./types";

/**
 * The drawer's one way in to the rest of the app. Null until something
 * provides a driver (the integration step does, wrapping the Dockview tree);
 * while null, the drawer says so instead of showing empty lists.
 */
export const BundleDrawerContext = createContext<BundleDrawerDriver | null>(null);
