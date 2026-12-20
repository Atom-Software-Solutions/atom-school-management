import { cloudinaryConfig, imageUrlProblem, signParams, uploadTicket } from './cloudinary.logic';

const cfg = { cloudName: 'demo-cloud', apiKey: 'key123', apiSecret: 'secret' };
const school = 'school-a';
const url = (path: string) => `https://res.cloudinary.com/demo-cloud/image/upload/${path}`;

describe('cloudinary config', () => {
  it('reads CLOUDINARY_URL or the three separate variables', () => {
    expect(cloudinaryConfig({ CLOUDINARY_URL: 'cloudinary://111:abc@my-cloud' })).toEqual({ apiKey: '111', apiSecret: 'abc', cloudName: 'my-cloud' });
    expect(cloudinaryConfig({ CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' })).toEqual({
      cloudName: 'c',
      apiKey: 'k',
      apiSecret: 's',
    });
    expect(cloudinaryConfig({ CLOUDINARY_CLOUD_NAME: 'c' })).toBeNull();
  });
});

describe('upload signature', () => {
  it("matches Cloudinary's documented example", () => {
    // https://cloudinary.com/documentation/authentication_signatures
    expect(signParams({ eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop', public_id: 'sample_image', timestamp: 1315060510 }, 'abcd')).toBe(
      'bfd09f95f331f558cbd1320e67aa8d488770583e',
    );
  });

  it('logo: one fixed id per school that replaces the old one; signed over exactly the params sent', () => {
    const t = uploadTicket(cfg, school, 'SCHOOL_LOGO', new Date('2026-12-08T10:00:00Z'));
    expect(t.params).toMatchObject({ public_id: 'atom/schools/school-a/logo', overwrite: 'true', invalidate: 'true', allowed_formats: 'jpg,jpeg,png,webp' });
    expect(t.upload_url).toBe('https://api.cloudinary.com/v1_1/demo-cloud/image/upload');
    expect(t.signature).toBe(signParams({ ...t.params, timestamp: t.timestamp }, 'secret'));
    expect(JSON.stringify(t)).not.toContain('secret');
  });

  it("student photos get a new id in the school's folder", () => {
    const t = uploadTicket(cfg, school, 'STUDENT_PHOTO', new Date(), 'abc-123');
    expect(t.params.public_id).toBe('atom/schools/school-a/students/abc-123');
    expect(t.params.overwrite).toBeUndefined();
  });
});

describe('saving an image URL', () => {
  it("accepts the school's own upload, with or without transformations, and empty to clear", () => {
    expect(imageUrlProblem(url('v1733650000/atom/schools/school-a/logo.png'), school, cfg)).toBeNull();
    expect(imageUrlProblem(url('c_limit,w_1000/v1/atom/schools/school-a/students/x.jpg'), school, cfg)).toBeNull();
    expect(imageUrlProblem('', school, cfg)).toBeNull();
    expect(imageUrlProblem(null, school, cfg)).toBeNull();
  });

  it("refuses another school's image, other sites, other Cloudinary accounts and data URLs", () => {
    expect(imageUrlProblem(url('v1/atom/schools/school-b/logo.png'), school, cfg)).toMatch(/different school/);
    expect(imageUrlProblem('https://example.com/logo.png', school, cfg)).toMatch(/uploaded through Atom/);
    expect(imageUrlProblem('https://res.cloudinary.com/other/image/upload/v1/atom/schools/school-a/logo.png', school, cfg)).toMatch(/uploaded through Atom/);
    expect(imageUrlProblem('data:image/png;base64,AAAA', school, cfg)).toMatch(/Upload the image/);
  });
});
