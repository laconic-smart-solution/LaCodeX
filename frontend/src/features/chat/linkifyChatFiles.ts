const CODE_OR_LINK = /(```[\s\S]*?```|`[^`\n]+`|\[[^\]]*\]\([^)]+\))/g;
const FILE_REF =
  /(?:[A-Za-z]:[\\/][^\s`"'<>]+|(?:[\w.-]+[\\/])*[\w.-]+\.(?:md|markdown|txt|pdf|docx?|xlsx?|pptx?|csv|json|ya?ml|tsx?|jsx?|mjs|cjs|py|rs|go|java|kt|swift|rb|php|html?|css|scss|svg|png|jpe?g|gif|webp|drawio|xml|toml|ini))/gi;

/** Turn bare file names in chat markdown into links so they can open on the right. */
export function linkifyChatFiles(markdown: string): string {
  return markdown
    .split(CODE_OR_LINK)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      return part.replace(FILE_REF, (match) => `[${match}](${match.replace(/\\/g, '/')})`);
    })
    .join('');
}
