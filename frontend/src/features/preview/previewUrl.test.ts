import { describe, expect, it } from 'vitest';
import { filePathFromHref, isHttpUrl, safeHttpUrl } from './previewUrl';

describe('preview URLs', () => {
  it('accepts http and https links', () => {
    expect(isHttpUrl('https://operations.osmfoundation.org/policies/nominatim/')).toBe(true);
    expect(safeHttpUrl('https://example.com/docs')).toBe('https://example.com/docs');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('https://user:pass@example.com')).toBeNull();
  });

  it('reads workspace files from markdown hrefs', () => {
    expect(filePathFromHref('PetCare-Practice-Report.docx')).toBe('PetCare-Practice-Report.docx');
    expect(filePathFromHref('./docs/navigation-system.md')).toBe('docs/navigation-system.md');
    expect(filePathFromHref('D:\\GitHub\\PetCare\\screen.png')).toBe('D:/GitHub/PetCare/screen.png');
    expect(filePathFromHref('https://example.com')).toBeNull();
    expect(filePathFromHref('mailto:dev@example.com')).toBeNull();
  });
});
