import React from "react";
import type { PluginTheme } from "@getpaseo/plugin";
import {
  Pressable,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";

export type Colors = PluginTheme["colors"];
export function Action({
  colors,
  label,
  onPress,
  primary = false,
  disabled = false,
}: {
  colors: Colors;
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 40,
        justifyContent: "center",
        alignSelf: "flex-start",
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 9,
        opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
        backgroundColor: primary ? colors.accent : colors.surface2,
      })}
    >
      <Text
        style={{
          color: primary ? colors.accentForeground : colors.foreground,
          fontSize: 13,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
export function Field({
  colors,
  label,
  ...props
}: TextInputProps & { colors: Colors; label: string }) {
  return (
    <View style={{ gap: 5 }}>
      <Text
        style={{ fontSize: 13, fontWeight: "600", color: colors.foreground }}
      >
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.foregroundMuted}
        {...props}
        style={{
          color: colors.foreground,
          fontSize: 14,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: 8,
          minHeight: props.multiline ? 85 : 42,
          backgroundColor: colors.surface0,
          textAlignVertical: props.multiline ? "top" : "center",
          paddingHorizontal: 11,
          paddingVertical: 9,
        }}
      />
    </View>
  );
}
export function Detail({
  colors,
  children,
  error = false,
}: {
  colors: Colors;
  children: React.ReactNode;
  error?: boolean;
}) {
  return (
    <Text
      accessibilityRole={error ? "alert" : undefined}
      style={{
        color: error ? colors.statusDanger : colors.foregroundMuted,
        fontSize: 13,
        lineHeight: 19,
      }}
    >
      {children}
    </Text>
  );
}
export function Heading({
  colors,
  children,
}: {
  colors: Colors;
  children: React.ReactNode;
}) {
  return (
    <Text
      accessibilityRole="header"
      style={{ color: colors.foreground, fontSize: 16, fontWeight: "600" }}
    >
      {children}
    </Text>
  );
}
export function Card({
  colors,
  children,
}: {
  colors: Colors;
  children: React.ReactNode;
}) {
  return (
    <View
      style={{
        borderRadius: 12,
        borderColor: colors.border,
        borderWidth: 1,
        padding: 15,
        gap: 12,
        backgroundColor: colors.surface1,
      }}
    >
      {children}
    </View>
  );
}
