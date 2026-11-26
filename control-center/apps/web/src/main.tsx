import { createRoot } from "react-dom/client";
import { Operations } from "./App.js";

export function mountOperations(element: HTMLElement) {
  createRoot(element).render(<Operations />);
}
