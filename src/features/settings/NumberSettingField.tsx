import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { View } from 'react-native';

import { Field } from '@/components/Field';
import { ROW_INSET } from '@/components/SettingsList';
import { Text } from '@/components/Text';
import { saveSetting } from '@/state/saveSetting';
import { spacing } from '@/theme/tokens';

/** The whole-number settings Conversations edits with a field. */
type NumberSetting = 'doingHours' | 'recentLimit';

/**
 * A whole-number setting, saved on every accepted change.
 *
 * Not when the field loses focus: closing the Settings sheet with the field
 * still focused never blurred it, so the number was written only after some
 * other control took focus first — the bug where it "saved only when another
 * setting changed too". An empty field writes nothing; it is put back to the
 * stored value when it loses focus.
 */
export function NumberSettingField({ setting, label, detail, value, testID }: {
  setting: NumberSetting;
  label: string;
  detail: string;
  value: number;
  testID: string;
}) {
  const db = useSQLiteContext();
  const [text, setText] = useState(() => String(value));
  const change = (next: string) => {
    const digits = next.replace(/[^0-9]/g, '');
    setText(digits);
    const number = Number(digits);
    if (digits !== '' && Number.isFinite(number) && number !== value) {
      saveSetting(db, setting, number);
    }
  };
  const blur = () => {
    const number = Number(text);
    setText(String(text.trim() === '' || !Number.isFinite(number) ? value : number));
  };
  return (
    <View style={{ gap: spacing.sm }}>
      <Field
        label={label}
        labelInset={ROW_INSET}
        value={text}
        onChangeText={change}
        onBlur={blur}
        keyboardType="number-pad"
        returnKeyType="done"
        testID={testID}
      />
      <Text variant="caption" color="secondary" style={{ paddingHorizontal: ROW_INSET }}>
        {detail}
      </Text>
    </View>
  );
}
