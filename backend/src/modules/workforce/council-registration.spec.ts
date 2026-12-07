import { councilRegistrationOf } from './council-registration';

describe('councilRegistrationOf', () => {
  it('reconhece a sigla e a região no nome', () => {
    expect(
      councilRegistrationOf({
        name: 'CRT-03',
        issuer: 'SENAI',
        credentialId: ' 0123456789 ',
      }),
    ).toEqual({
      type: 'CRT',
      registrationNumber: '0123456789',
      region: '03',
      issuingAuthority: 'CRT-03',
    });
    expect(
      councilRegistrationOf({ name: 'crea pe', credentialId: '1' }),
    ).toMatchObject({ type: 'CREA', region: 'PE' });
    expect(
      councilRegistrationOf({ name: 'CFT', credentialId: '9' }),
    ).toMatchObject({ type: 'CFT', region: null });
  });

  it('usa o emissor quando o nome não diz o conselho', () => {
    expect(
      councilRegistrationOf({
        name: 'Técnico em refrigeração',
        issuer: 'CRT-04',
        credentialId: '55',
      }),
    ).toMatchObject({ type: 'CRT', region: '04', issuingAuthority: 'CRT-04' });
  });

  it('ignora certificação comum, palavra parecida e registro sem número', () => {
    expect(
      councilRegistrationOf({ name: 'NR-35', credentialId: 'x' }),
    ).toBeNull();
    expect(
      councilRegistrationOf({ name: 'Creativo', credentialId: 'x' }),
    ).toBeNull();
    expect(
      councilRegistrationOf({ name: 'CRT-03', credentialId: '  ' }),
    ).toBeNull();
  });
});
