import type { CurrentUser } from '../access/current-user';
import type { Permission } from '../access/permissions';
import { allowedAudiencesFor } from './calendar.service';

function makeUser(opts: {
  isPresident?: boolean;
  roles?: string[];
  permissions?: Permission[];
}): CurrentUser {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'test@example.com',
    name: 'Test User',
    isPresident: opts.isPresident ?? false,
    roles: (opts.roles ?? []).map((name, i) => ({ id: `r-${i}`, name })),
    permissions: new Set(opts.permissions ?? []),
    profile: {
      avatarUrl: null,
      phone: '',
      university: '',
      faculty: '',
      academicYear: '',
      bio: '',
      github: '',
      linkedin: '',
    },
  };
}

describe('allowedAudiencesFor', () => {
  it('allows all audiences for President', () => {
    expect(allowedAudiencesFor(makeUser({ isPresident: true }))).toEqual([
      'high_board',
      'board',
      'both',
    ]);
  });

  it('allows all audiences for any role with calendar.manage permission', () => {
    expect(
      allowedAudiencesFor(
        makeUser({ roles: ['Member'], permissions: ['calendar.manage'] }),
      ),
    ).toEqual(['high_board', 'board', 'both']);
  });

  it('allows high_board and both for High Board only', () => {
    expect(allowedAudiencesFor(makeUser({ roles: ['High Board'] }))).toEqual([
      'both',
      'high_board',
    ]);
  });

  it('allows board and both for Board only', () => {
    expect(allowedAudiencesFor(makeUser({ roles: ['Board'] }))).toEqual([
      'both',
      'board',
    ]);
  });

  it('allows both high_board, board, and both when user has both roles', () => {
    expect(
      allowedAudiencesFor(makeUser({ roles: ['High Board', 'Board'] })),
    ).toEqual(['both', 'high_board', 'board']);
  });

  it('returns null for regular Member without calendar.manage', () => {
    expect(allowedAudiencesFor(makeUser({ roles: ['Member'] }))).toBeNull();
  });
});
