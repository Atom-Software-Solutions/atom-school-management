import { reportCardImage } from './report-card-images';

const up = 'https://res.cloudinary.com/demo/image/upload/v1/atom/schools/s1/';

describe('report card images', () => {
  it('fetches Cloudinary images at print size: PNG logo, face-cropped JPEG photo', () => {
    expect(reportCardImage(`${up}logo.png`, 'logo')).toBe(
      'https://res.cloudinary.com/demo/image/upload/f_png,q_auto,c_fit,w_288,h_288/v1/atom/schools/s1/logo.png',
    );
    expect(reportCardImage(`${up}students/a.jpg`, 'photo')).toContain('/f_jpg,q_auto,c_fill,g_face,w_288,h_288/');
  });

  it('keeps older inline photos, drops missing or unsafe ones', () => {
    expect(reportCardImage('data:image/png;base64,AAA', 'photo')).toBe('data:image/png;base64,AAA');
    expect(reportCardImage(null, 'logo')).toBeNull();
    expect(reportCardImage('http://plain.example/logo.png', 'logo')).toBeNull();
    expect(reportCardImage('javascript:alert(1)', 'logo')).toBeNull();
  });
});
