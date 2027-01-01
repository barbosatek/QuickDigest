export function markdownToSpeechText(markdown: string): string {
  return (
    markdown
      // Remove fenced code blocks
      .replace(/```[\s\S]*?```/g, " ")
      // Remove inline code backticks (keep content)
      .replace(/`([^`]*)`/g, "$1")
      // Replace images with alt text
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      // Replace links with label (or URL when label is empty)
      .replace(/\[([^\]]*)\]\(([^)]*)\)/g, (_m, label: string, url: string) =>
        label.trim() ? label : url,
      )
      // Remove headings, blockquotes, unordered/ordered list markers, horizontal rules
      .replace(/^\s*#{1,6}\s+/gm, "")
      .replace(/^\s*>\s?/gm, "")
      .replace(/^\s*[-*+]\s+/gm, "")
      .replace(/^\s*\d+\.\s+/gm, "")
      .replace(/^\s*([-*_]){3,}\s*$/gm, "")
      // Strip bold, strikethrough, asterisk emphasis, and word-boundary underscore emphasis (Fix B7d)
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/__(.*?)__/g, "$1")
      .replace(/~~(.*?)~~/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/(^|[\s(])_([^_\n]+)_(?=[\s.,!?;:)]|$)/g, "$1$2")
      // Collapse whitespace and clean stray spaces before punctuation
      .replace(/\s+/g, " ")
      .replace(/\s+([.,!?;:])/g, "$1")
      .trim()
  );
}
