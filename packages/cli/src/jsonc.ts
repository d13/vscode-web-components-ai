/** Whether the JSON holds the same once parsed and written back, unlike repeated keys and very long numbers. */
export function isLossless(text: string): boolean {
  const compact = text.replace(/("(?:\\.|[^"\\])*")|\s+/g, (_, string?: string) =>
    string != null ? JSON.stringify(JSON.parse(string)) : '',
  );
  return compact === JSON.stringify(JSON.parse(text));
}

/** Parses JSON with comments and trailing commas, as VS Code allows in its settings. */
export function parseJsonc(text: string): unknown {
  const json = text
    .replace(/^\uFEFF/, '')
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (_, string?: string) => string ?? ' ')
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string?: string) => string ?? '');
  return json.trim() === '' ? undefined : JSON.parse(json);
}
