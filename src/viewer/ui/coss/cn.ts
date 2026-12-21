// From COSS UI (coss.com/ui, MIT, see LICENSE): joins class names, later
// Tailwind utilities overriding earlier ones of the same property.
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
