import { router } from 'expo-router';

import { openRemoteFile } from '../navigation';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

beforeEach(() => jest.mocked(router.push).mockClear());

it('opens a file in the chat\'s tab strip where there is one', () => {
  const openTab = jest.fn();
  openRemoteFile({ tabbed: true, openTab, connectionId: 'host-a', path: '/srv/a.md', title: 'a.md' });
  expect(openTab).toHaveBeenCalledWith('/srv/a.md', 'a.md');
  expect(router.push).not.toHaveBeenCalled();
});

it('pushes a screen of its own on a phone, carrying the host and the path', () => {
  openRemoteFile({ tabbed: false, openTab: jest.fn(), connectionId: 'host-a', path: '/srv/a.md' });
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/chat/file',
    params: { connectionId: 'host-a', path: '/srv/a.md' },
  });
});
