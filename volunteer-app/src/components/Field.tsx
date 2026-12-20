import { useState } from 'react';
import { TextInput, View } from 'react-native';
import type { KeyboardTypeOptions, StyleProp, ViewStyle } from 'react-native';
import { colors, fonts, radii } from '../theme';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { PressableScale } from './PressableScale';
import { Txt } from './Text';

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  icon,
  error,
  hint,
  secureTextEntry,
  keyboardType,
  autoCapitalize = 'none',
  autoComplete,
  multiline,
  maxLength,
  editable = true,
  style,
  onSubmitEditing,
  returnKeyType,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  icon?: IconName;
  error?: string | null;
  hint?: string;
  secureTextEntry?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoComplete?: 'name' | 'tel' | 'off';
  multiline?: boolean;
  maxLength?: number;
  editable?: boolean;
  style?: StyleProp<ViewStyle>;
  onSubmitEditing?: () => void;
  returnKeyType?: 'done' | 'next' | 'go';
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[{ gap: 7 }, style]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 12.5, color: colors.inkMuted, letterSpacing: 0.2 }}>{label}</Txt>
        {maxLength && value.length > 0 ? (
          <Txt variant="tiny" color={colors.mutedLight}>
            {value.length}/{maxLength}
          </Txt>
        ) : null}
      </View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: multiline ? 'flex-start' : 'center',
          gap: 10,
          minHeight: multiline ? 100 : 52,
          paddingHorizontal: 15,
          paddingVertical: multiline ? 13 : 0,
          borderRadius: radii.lg,
          backgroundColor: editable ? colors.card : colors.paperDim,
          borderWidth: 1.5,
          borderColor: error ? colors.danger : focused ? colors.ink : colors.line,
        }}
      >
        {icon ? <Icon name={icon} size={19} color={focused ? colors.ink : colors.muted} strokeWidth={1.9} /> : null}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={placeholder}
          placeholderTextColor={colors.mutedLight}
          secureTextEntry={secureTextEntry}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoComplete={autoComplete}
          autoCorrect={false}
          multiline={multiline}
          maxLength={maxLength}
          editable={editable}
          onSubmitEditing={onSubmitEditing}
          returnKeyType={returnKeyType}
          style={{
            flex: 1,
            fontFamily: fonts.bodyMedium,
            fontSize: 16,
            color: colors.ink,
            paddingVertical: 14,
            minHeight: multiline ? 76 : undefined,
            textAlignVertical: multiline ? 'top' : 'center',
            outlineStyle: 'none',
          } as never}
        />
      </View>
      {error ? (
        <Txt variant="small" color={colors.danger}>
          {error}
        </Txt>
      ) : hint ? (
        <Txt variant="small" color={colors.muted}>
          {hint}
        </Txt>
      ) : null}
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  compact,
}: {
  options: { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (value: T) => void;
  compact?: boolean;
}) {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.paperDim, borderRadius: radii.lg, padding: 4, gap: 3 }}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <PressableScale
            key={option.value}
            onPress={() => onChange(option.value)}
            scaleTo={0.98}
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              paddingVertical: compact ? 7 : 10,
              borderRadius: radii.md,
              backgroundColor: selected ? colors.ink : 'transparent',
            }}
          >
            {option.icon ? <Icon name={option.icon} size={15} color={selected ? colors.white : colors.muted} strokeWidth={2} /> : null}
            <Txt style={{ fontFamily: selected ? fonts.bodySemi : fonts.bodyMedium, fontSize: compact ? 12 : 13, color: selected ? colors.white : colors.muted }}>
              {option.label}
            </Txt>
          </PressableScale>
        );
      })}
    </View>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  tone = 'ink',
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  tone?: 'ink' | 'mint' | 'accent' | 'danger';
}) {
  const tones = {
    ink: { color: colors.ink, soft: colors.paperDim, solid: colors.ink },
    mint: { color: colors.mint, soft: colors.mintSoft, solid: colors.mint },
    accent: { color: colors.accent, soft: colors.accentSoft, solid: colors.accent },
    danger: { color: colors.danger, soft: colors.dangerSoft, solid: colors.danger },
  }[tone];
  return (
    <PressableScale
      onPress={onPress}
      scaleTo={0.96}
      style={{
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderRadius: radii.pill,
        backgroundColor: selected ? tones.solid : colors.card,
        borderWidth: 1.2,
        borderColor: selected ? tones.solid : colors.line,
      }}
    >
      <Txt style={{ fontFamily: fonts.bodySemi, fontSize: 13, color: selected ? colors.white : colors.inkMuted }}>{label}</Txt>
    </PressableScale>
  );
}
