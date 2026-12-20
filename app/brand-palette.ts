export function parsePalette(value: string): string[] {
  return value.split(/[\s,，、]+/).filter(Boolean);
}
