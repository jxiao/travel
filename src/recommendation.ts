const limits = { name: 120, city: 80, address: 240, link: 500, notes: 500 };
type Field = keyof typeof limits;

export function parseRecommendation(text: string) {
  const fields: Partial<Record<Field, string>> = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^\s*(name|city|address|link|notes)\s*:(.*)$/i.exec(line);
    if (!match) throw new Error("Use one labeled field per line.");
    const key = match[1].toLowerCase() as Field;
    const value = match[2].trim();
    if (key in fields) throw new Error(`Include ${key} only once.`);
    if (value.length > limits[key] || value.includes("\u0000")) throw new Error(`Check ${key} (up to ${limits[key]} characters).`);
    if (key === "link" && value) {
      let url: URL | undefined;
      try { url = new URL(value); } catch { /* Show the same guidance for all invalid links. */ }
      if (url?.protocol !== "https:" || url.username || url.password) throw new Error("Use an HTTPS link without credentials.");
    }
    fields[key] = value;
  }
  if (!fields.name) throw new Error("Include a Name line.");
  return fields;
}
