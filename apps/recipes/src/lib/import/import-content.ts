/** A picked screenshot or video. */
export type ImportFile = Readonly<{ uri: string; name: string; mimeType: string }>;

export type ImportRequest =
  | Readonly<{ kind: 'link'; url: string }>
  | Readonly<{ kind: 'text'; url: string; text: string }>
  | Readonly<{ kind: 'image'; url: string; file: ImportFile }>
  | Readonly<{ kind: 'video'; url: string; file: ImportFile; caption: string }>;

export type ImportSource = ImportRequest['kind'];

/** What the user has entered so far. */
export type ImportContent = Readonly<{
  source: ImportSource;
  url: string;
  /** The post's text, or a video's caption. */
  text: string;
  /** The screenshot or video of the current source. */
  file: ImportFile | null;
}>;

export const EMPTY_IMPORT: ImportContent = { source: 'link', url: '', text: '', file: null };

/** Another source keeps the link and the text, but not the file: it is of the other kind. */
export function withSource(content: ImportContent, source: ImportSource): ImportContent {
  return { ...content, source, file: null };
}

/** The import to send, or undefined while the source's required part is missing. */
export function importRequest({
  source,
  url,
  text,
  file,
}: ImportContent): ImportRequest | undefined {
  switch (source) {
    case 'link':
      return url.trim() === '' ? undefined : { kind: source, url };
    case 'text':
      return text.trim() === '' ? undefined : { kind: source, url, text };
    case 'image':
      return file ? { kind: source, url, file } : undefined;
    case 'video':
      return file ? { kind: source, url, file, caption: text } : undefined;
  }
}
