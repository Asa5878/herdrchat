import { fireEvent, render } from '@testing-library/react-native';

import { saveSetting } from '@/state/saveSetting';
import { NumberSettingField } from '../NumberSettingField';

const mockDb = {};
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('@/state/saveSetting', () => ({ saveSetting: jest.fn() }));
jest.mock('@/theme/ThemeProvider', () => ({
  useTheme: () => ({ colors: jest.requireActual('@/theme/tokens').darkPalette }),
}));

const mockSave = saveSetting as jest.Mock;

const field = (props: { setting: 'doingHours' | 'recentLimit'; value: number; testID: string }) => (
  <NumberSettingField label="Number" detail="Detail" {...props} />
);

beforeEach(() => mockSave.mockClear());

// The bug: the number was written only when something else took focus, so
// closing Settings straight after typing lost it.
it('saves Working hours as soon as the number changes, with nothing else taking focus', async () => {
  const screen = await render(field({ setting: 'doingHours', value: 2, testID: 'field-doing-hours' }));
  await fireEvent.changeText(screen.getByTestId('field-doing-hours'), '5');
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(mockSave).toHaveBeenCalledWith(mockDb, 'doingHours', 5);
});

it('saves the Recently count the same way', async () => {
  const screen = await render(field({ setting: 'recentLimit', value: 20, testID: 'field-recent-limit' }));
  await fireEvent.changeText(screen.getByTestId('field-recent-limit'), '25');
  expect(mockSave).toHaveBeenCalledWith(mockDb, 'recentLimit', 25);
});

it('writes nothing while the field is empty, and restores the stored value on blur', async () => {
  const screen = await render(field({ setting: 'doingHours', value: 2, testID: 'field-doing-hours' }));
  const input = screen.getByTestId('field-doing-hours');
  await fireEvent.changeText(input, '');
  expect(mockSave).not.toHaveBeenCalled();
  await fireEvent(input, 'blur');
  expect(input).toHaveProp('value', '2');
});

it('does not rewrite the value it already holds', async () => {
  const screen = await render(field({ setting: 'recentLimit', value: 20, testID: 'field-recent-limit' }));
  await fireEvent.changeText(screen.getByTestId('field-recent-limit'), '20');
  expect(mockSave).not.toHaveBeenCalled();
});
