import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useCounts } from '@/features/communities/queries';
import { env } from '@/lib/env';
import { fontFamily } from '@/theme/fonts';

import { summarizeCounts } from './counts';

/**
 * The counts line under a profile's stats (social brief 04, section 4): "17 MLB this season ·
 * 3 NFL this season", and "14 of 48 verified" beneath it. The same component on your own Profile
 * and on anyone else's; `user_counts` is readable wherever the profile is (`can_view_user`).
 * Colours come from the screen, because one is a reference screen and the other is not.
 *
 * Nothing in demo mode: the reference has no such line, and the parity shots stay as they are.
 */
export function SeasonCounts({
  userId,
  ink,
  muted,
}: {
  userId?: string;
  ink: string;
  muted: string;
}) {
  const counts = useCounts(userId);
  if (env.demo || !counts.data) return null;
  const { seasons, verified } = summarizeCounts(counts.data);
  if (seasons.length === 0 && !verified) return null;
  return (
    <View style={s.wrap} testID="season-counts">
      {seasons.length > 0 ? (
        <Text style={[s.line, { color: ink }]}>{seasons.join(' · ')}</Text>
      ) : null}
      {verified ? <Text style={[s.meta, { color: muted }]}>{verified}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 2, paddingVertical: 8 },
  line: { fontSize: 13, fontFamily: fontFamily({ weight: 600 }) },
  meta: { fontSize: 11.5, fontFamily: fontFamily() },
});
