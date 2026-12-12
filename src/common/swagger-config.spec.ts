import { swaggerEnabled } from './swagger-config';

describe('swaggerEnabled', () => {
  it('is off in production and on Vercel', () => {
    expect(swaggerEnabled({ NODE_ENV: 'production' })).toBe(false);
    expect(swaggerEnabled({ VERCEL: '1' })).toBe(false);
  });

  it('is on in local development and tests', () => {
    expect(swaggerEnabled({ NODE_ENV: 'development' })).toBe(true);
    expect(swaggerEnabled({})).toBe(true);
  });

  it('can be turned on or off explicitly', () => {
    expect(swaggerEnabled({ VERCEL: '1', SWAGGER_ENABLED: 'true' })).toBe(true);
    expect(swaggerEnabled({ NODE_ENV: 'development', SWAGGER_ENABLED: 'False' })).toBe(false);
  });
});
