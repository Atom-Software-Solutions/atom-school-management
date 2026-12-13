import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UpdateSchoolDto } from './dto/update-school.dto';
import { supportOnlyChange } from './schools.service';

const errors = (body: object) =>
  validateSync(plainToInstance(UpdateSchoolDto, body)).map((e) => e.property);

describe('School profile rules', () => {
  it('lets the motto and address be cleared', () => {
    expect(errors({ motto: '', address: '' })).toEqual([]);
  });

  it('still refuses a 1-2 character motto or address', () => {
    expect(errors({ motto: 'ab', address: 'x' }).sort()).toEqual(['address', 'motto']);
  });

  it('keeps currency, time zone and school type for support', () => {
    expect(supportOnlyChange({ name: 'Ntare School', motto: 'Rise' })).toBe(false);
    expect(supportOnlyChange({ currency: 'KES' })).toBe(true);
    expect(supportOnlyChange({ timeZone: 'Africa/Nairobi' })).toBe(true);
    expect(supportOnlyChange({ institutionType: 'SECONDARY_SCHOOL' })).toBe(true);
    expect(supportOnlyChange({ billingEnabled: false })).toBe(true);
    expect(errors({ billingEnabled: 'no' })).toEqual(['billingEnabled']);
  });
});
