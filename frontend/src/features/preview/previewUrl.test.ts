import { describe, expect, it } from 'vitest';
import { filePathFromHref, isHttpUrl, addressToUrl, safeHttpUrl } from './previewUrl';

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

describe('addressToUrl', () => {
  it.each([
    ['example.com', 'https://example.com/'],
    ['example.com/docs?a=1', 'https://example.com/docs?a=1'],
    ['http://example.com', 'http://example.com/'],
    ['localhost:3000', 'http://localhost:3000/'],
    ['127.0.0.1:8000/docs', 'http://127.0.0.1:8000/docs'],
    ['how to center a div', 'https://www.google.com/search?q=how%20to%20center%20a%20div'],
    ['javascript:alert(1)', 'https://www.google.com/search?q=javascript%3Aalert(1)'],
    ['   ', null],
  ])('%s', (typed, url) => {
    expect(addressToUrl(typed)).toBe(url);
  });
});
