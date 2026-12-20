import { chatAttachmentsProblem, chatUploadTicket, extensionOf, type ChatAttachment } from './cloudinary.logic';

const cfg = { cloudName: 'demo', apiKey: 'k', apiSecret: 's' };
const S = 'school-1';
const C = 'chat-1';
const img = (path: string, extra: Partial<ChatAttachment> = {}): ChatAttachment => ({
  url: `https://res.cloudinary.com/demo/image/upload/v1733650000/${path}`,
  name: 'photo.jpg',
  size: 1000,
  kind: 'image',
  ...extra,
});

describe('Chat attachments', () => {
  it('photos go to the chat folder, resized', () => {
    const t = chatUploadTicket(cfg, S, C, 'image', 'IMG_1.JPG', new Date(0), 'abc');
    expect(t.upload_url).toBe('https://api.cloudinary.com/v1_1/demo/image/upload');
    expect(t.params.public_id).toBe('atom/schools/school-1/chat/chat-1/abc');
    expect(t.params.transformation).toBe('c_limit,w_1600,h_1600');
  });

  it('documents are raw files that keep their extension', () => {
    const t = chatUploadTicket(cfg, S, C, 'file', 'Term 1 Report.PDF', new Date(0), 'abc');
    expect(t.upload_url).toBe('https://api.cloudinary.com/v1_1/demo/raw/upload');
    expect(t.params.public_id).toBe('atom/schools/school-1/chat/chat-1/abc.pdf');
  });

  it('refuses other document types', () => {
    expect(() => chatUploadTicket(cfg, S, C, 'file', 'setup.exe')).toThrow(/PDF/);
    expect(extensionOf('no-extension')).toBe('');
  });

  it('accepts files from this chat', () => {
    expect(chatAttachmentsProblem([img('atom/schools/school-1/chat/chat-1/abc')], S, C, cfg)).toBeNull();
    const doc: ChatAttachment = {
      url: 'https://res.cloudinary.com/demo/raw/upload/v1/atom/schools/school-1/chat/chat-1/x.pdf',
      name: 'x.pdf',
      size: 5,
      kind: 'file',
    };
    expect(chatAttachmentsProblem([doc], S, C, cfg)).toBeNull();
  });

  it("refuses another chat's, another school's, or another site's files", () => {
    expect(chatAttachmentsProblem([img('atom/schools/school-1/chat/chat-2/abc')], S, C, cfg)).toMatch(/different chat/);
    expect(chatAttachmentsProblem([img('atom/schools/school-2/chat/chat-1/abc')], S, C, cfg)).toMatch(/different chat/);
    expect(chatAttachmentsProblem([img('atom/schools/school-1/chat/chat-1/../../logo')], S, C, cfg)).toMatch(/different chat/);
    expect(chatAttachmentsProblem([{ ...img('x'), url: 'https://evil.example/a.jpg' }], S, C, cfg)).toMatch(/through Atom/);
  });

  it('limits count and size', () => {
    const ok = img('atom/schools/school-1/chat/chat-1/a');
    expect(chatAttachmentsProblem([ok, ok, ok, ok, ok, ok], S, C, cfg)).toMatch(/at most 5/);
    expect(chatAttachmentsProblem([{ ...ok, size: 11 * 1024 * 1024 }], S, C, cfg)).toMatch(/10 MB/);
  });
});
