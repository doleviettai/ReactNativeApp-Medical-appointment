interface WebDocLike {
  createElement(tag: string): {
    href: string;
    download: string;
    style: { display: string };
    click(): void;
  };
  body?: {
    appendChild(el: unknown): void;
    removeChild(el: unknown): void;
  };
}

/** Triggers a browser CSV download on Web (with UTF-8 BOM for Excel Vietnamese compatibility). */
export async function exportCsvFile(filename: string, csvContent: string): Promise<'shared' | 'downloaded' | 'fallback'> {
  const g = globalThis as unknown as {
    document?: WebDocLike;
    Blob?: typeof Blob;
    URL?: { createObjectURL?: (b: Blob) => string; revokeObjectURL?: (u: string) => void };
  };
  try {
    if (g.document && g.Blob && g.URL?.createObjectURL) {
      const blob = new g.Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = g.URL.createObjectURL(blob);
      const link = g.document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      g.document.body?.appendChild(link);
      link.click();
      g.document.body?.removeChild(link);
      setTimeout(() => g.URL?.revokeObjectURL?.(url), 1000);
      return 'downloaded';
    }
  } catch {
    // fall through
  }
  return 'fallback';
}
