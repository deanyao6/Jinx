import React from 'react';
import { ScrollView } from 'react-native';

import { SPORTS, SPORT_SHORT_LABEL, type Sport } from '@jinx/core';

import { Chip } from '@/components/Chip';

type Props = {
  selected: string | null | undefined;
  /** Tapping the selected chip again passes null when `toggle` is set (a filter), else the sport. */
  onSelect: (sport: Sport | null) => void;
  /** An "Any" chip first, selected when nothing is. */
  any?: string;
  toggle?: boolean;
};

/**
 * The one row of league chips (goal builder, log sheet, search filter). Nine sports do not wrap
 * well beside other chips, so it scrolls sideways: the pros first, then the college sports, in
 * core's `SPORTS` order with its short labels ("CFB", "WBB"). A new sport is a row in core, never
 * a list here (the sport registry test fails on a hand-written list).
 */
export function SportChips({ selected, onSelect, any, toggle = false }: Props) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel="Leagues"
    >
      {any ? <Chip label={any} selected={!selected} onPress={() => onSelect(null)} /> : null}
      {SPORTS.map((s) => (
        <Chip
          key={s}
          label={SPORT_SHORT_LABEL[s]}
          selected={selected === s}
          onPress={() => onSelect(toggle && selected === s ? null : s)}
        />
      ))}
    </ScrollView>
  );
}
