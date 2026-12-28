/** Parses JSON with comments and trailing commas, as VS Code allows in its settings. */
export function parseJsonc(text: string): unknown {
  const json = text
    .replace(/^\uFEFF/, '')
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (_, string?: string) => string ?? ' ')
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string?: string) => string ?? '');
  return json.trim() === '' ? undefined : JSON.parse(json);
}
