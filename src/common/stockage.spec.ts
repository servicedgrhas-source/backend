import { typeReel, typeServi } from './stockage';

/** Le contenu décide du type d'un fichier reçu, jamais son nom ni l'expéditeur (03/12/2026). */
describe('Type réel des fichiers reçus', () => {
  const octets = (...x: number[]) => Buffer.from(x);

  it('reconnaît un PDF, une photo JPEG, PNG, WEBP ou HEIC', () => {
    expect(typeReel(Buffer.from('%PDF-1.7\n…'))).toBe('application/pdf');
    expect(typeReel(octets(0xff, 0xd8, 0xff, 0xe0, 0, 0))).toBe('image/jpeg');
    expect(
      typeReel(octets(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)),
    ).toBe('image/png');
    expect(typeReel(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(typeReel(Buffer.from('\0\0\0\x18ftypheic\0\0'))).toBe('image/heic');
  });

  it('refuse une page web, même appelée « demande.pdf »', () => {
    expect(
      typeReel(Buffer.from('<html><script>alert(1)</script></html>')),
    ).toBeNull();
    expect(typeReel(Buffer.from('<svg onload="x()"/>'))).toBeNull();
    expect(typeReel(Buffer.alloc(0))).toBeNull();
    expect(typeReel(undefined)).toBeNull();
  });

  it('ne rend au navigateur qu’un PDF ou une photo', () => {
    expect(typeServi('application/pdf')).toBe('application/pdf');
    expect(typeServi('IMAGE/PNG; charset=binary')).toBe('image/png');
    expect(typeServi('text/html')).toBeNull();
    expect(typeServi('image/svg+xml')).toBeNull();
    expect(typeServi(null)).toBeNull();
  });
});
