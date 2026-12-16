import { createGroup, joinAs, memberNames } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('device B joins by link, picks Ben, and the token leaves the address bar', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  const b = await newDevice('B');

  const link = await createGroup(
    a,
    { group: 'Flat 12', you: 'Ana', others: ['Ben', 'Chloe'] },
    watch,
  );
  // The token is in the fragment, so no server ever sees it (D01).
  expect(link.url).toMatch(/\/g#t=/);
  // Device A already has its member, so its address bar holds no token either.
  expect(a.page.url()).not.toContain(link.token);

  await b.page.goto(link.url);
  await expect(b.page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
  await expect(b.page.getByText('You opened the group Flat 12')).toBeVisible();
  expect(b.page.url()).not.toContain(link.token);
  expect(new URL(b.page.url()).hash).toBe('');

  await joinAs(b, link, 'Ben');
  expect(b.page.url()).not.toContain(link.token);
  expect(new URL(b.page.url()).hash).toBe('');

  // The device remembers the choice: a reload skips "Who are you?".
  await b.page.reload();
  await expect(b.page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();

  const expected = ['Ana', 'Ben', 'Chloe'];
  expect(await memberNames(a.page)).toEqual(expected);
  expect(await memberNames(b.page)).toEqual(expected);
  // Balances shows the group name in the app header.
  await a.page.goto('/group');
  await b.page.goto('/group');
  await expect(a.page.getByRole('banner').getByText('Flat 12')).toBeVisible();
  await expect(b.page.getByRole('banner').getByText('Flat 12')).toBeVisible();
});
