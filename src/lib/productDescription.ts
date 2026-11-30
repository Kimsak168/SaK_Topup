const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
  "#39": "'",
};

export function cleanProductDescription(value: string): string {
  let decoded = value;

  // Some supplier descriptions arrive escaped more than once.
  for (let i = 0; i < 3; i += 1) {
    const next = decoded.replace(/&(#x[\da-f]+|#\d+|#39|amp|apos|gt|lt|nbsp|quot);/gi, (entity, code: string) => {
      if (code.toLowerCase().startsWith("#x")) {
        const point = Number.parseInt(code.slice(2), 16);
        return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
      }
      if (code.startsWith("#")) {
        const point = Number.parseInt(code.slice(1), 10);
        return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
      }
      return NAMED_ENTITIES[code.toLowerCase()] ?? entity;
    });

    if (next === decoded) break;
    decoded = next;
  }

  return decoded
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .trim();
}
