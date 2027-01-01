export interface Article {
  title: string;
  author: string | null;
  paragraphs: string[];
  isPreview: boolean;
}

export function articleText(article: Article): string {
  return article.paragraphs.join("\n\n");
}
