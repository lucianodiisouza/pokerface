export const NAME_KEY = "pokerface:name";

export function getStoredName(): string {
  return localStorage.getItem(NAME_KEY) ?? "";
}

export function storeName(name: string): void {
  localStorage.setItem(NAME_KEY, name);
}
