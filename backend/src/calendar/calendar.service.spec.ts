import type { CurrentUser } from '../access/current-user';
import type { Permission } from '../access/permissions';
import { allowedAudiencesFor } from './calendar.service';

type Mark = 'high_board' | 'board';
/** A role: its name, and the calendar marker it carries (if any). */
type RoleSpec = { name: string; mark?: Mark };
const HIGH_BOARD: RoleSpec = { name: 'High Board', mark: 'high_board' };
const BOARD: RoleSpec = { name: 'Board', mark: 'board' };
const MEMBER: RoleSpec = { name: 'Member' };

function makeUser(opts: {
  isPresident?: boolean;
  roles?: RoleSpec[];
  permissions?: Permission[];
}): CurrentUser {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'test@example.com',
    name: 'Test User',
    isPresident: opts.isPresident ?? false,
    roles: (opts.roles ?? []).map((r, i) => ({
      id: `r-${i}`,
      name: r.name,
      calendarAudience: r.mark ?? null,
    })),
    permissions: new Set(opts.permissions ?? []),
    profile: {
      phone: null,
      birthday: null,
      gender: null,
      linkedinUrl: null,
      facebookUrl: null,
      portfolioUrl: null,
      avatarUrl: null,
      complete: false,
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
        makeUser({ roles: [MEMBER], permissions: ['calendar.manage'] }),
      ),
    ).toEqual(['high_board', 'board', 'both']);
  });

  it('allows high_board and both for High Board only', () => {
    expect(allowedAudiencesFor(makeUser({ roles: [HIGH_BOARD] }))).toEqual([
      'both',
      'high_board',
    ]);
  });

  it('allows board and both for Board only', () => {
    expect(allowedAudiencesFor(makeUser({ roles: [BOARD] }))).toEqual([
      'both',
      'board',
    ]);
  });

  it('allows both high_board, board, and both when user has both roles', () => {
    expect(
      allowedAudiencesFor(makeUser({ roles: [HIGH_BOARD, BOARD] })),
    ).toEqual(['both', 'high_board', 'board']);
  });

  it('goes by the marker on the role, not its name', () => {
    // Renamed roles keep their access...
    expect(
      allowedAudiencesFor(
        makeUser({ roles: [{ name: 'Executive Team', mark: 'high_board' }] }),
      ),
    ).toEqual(['both', 'high_board']);
    // ...and a role that is merely called "Board" or "High Board" gets none.
    expect(
      allowedAudiencesFor(
        makeUser({ roles: [{ name: 'Board' }, { name: 'High Board' }] }),
      ),
    ).toBeNull();
  });

  it('returns null for regular Member without calendar.manage', () => {
    expect(allowedAudiencesFor(makeUser({ roles: [MEMBER] }))).toBeNull();
  });
});
