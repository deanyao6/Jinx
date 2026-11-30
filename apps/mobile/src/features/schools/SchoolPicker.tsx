import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { SPORT_LABEL, type CollegeSport } from '@jinx/core';

import { Chip } from '@/components/Chip';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Loading } from '@/components/Loading';
import { Notice } from '@/components/Notice';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { PickRow } from '@/features/account/ui/PickRow';
import type { Team } from '@/features/teams/queries';
import { NEUTRAL_TEAM_KEY } from '@/theme/reference/teams';
import { TeamTheme } from '@/theme/reference/TeamTheme';
import { useTheme } from '@/theme/ThemeProvider';

import {
  PICKER_SPORTS,
  followedSports,
  groupByConference,
  conferenceLine,
  isPicked,
  placeLine,
  toggleSchool,
  whichQuestion,
  type School,
} from './picker';
import { fetchTeams, useSchoolDirectory, useSearchSchools } from './queries';

type Props = {
  selected: Team[];
  onChange: (teams: Team[]) => void;
  /** Development builds only: a deep link's `?schoolQuery=` and `?openConference=`, so a
   * scripted walk can show search and a conference section (the simulator takes no taps). */
  initialQuery?: string;
  initialOpen?: string;
};

/**
 * Pick a school once and get its teams (docs/prompts/college/00_foundation.md step 8).
 *
 * About 365 schools do not fit the pros' tiles, so this is a search field on top and conference
 * sections below, each closed until tapped. The sports chips say which of a school's teams a
 * pick adds; a school already picked is unpicked whole. Plain names in the school's colours,
 * never a logo or an association's mark.
 */
export function SchoolPicker({ selected, onChange, initialQuery, initialOpen }: Props) {
  const theme = useTheme();
  const [query, setQuery] = useState(__DEV__ ? (initialQuery ?? '') : '');
  const [sports, setSports] = useState<CollegeSport[]>(() => followedSports(selected));
  const [open, setOpen] = useState<Set<string>>(
    new Set(__DEV__ && initialOpen ? [initialOpen] : []),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const searching = query.trim().length >= 2;
  const directory = useSchoolDirectory();
  const search = useSearchSchools(query);
  const sections = useMemo(() => groupByConference(directory.data ?? []), [directory.data]);
  const question = searching ? whichQuestion(query, search.data ?? []) : null;

  const toggleSport = (s: CollegeSport) =>
    setSports((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  const pick = async (school: School) => {
    setFailure(null);
    setBusy(school.school_id);
    try {
      const teams = isPicked(school, selected) ? [] : await fetchTeams(school.team_ids);
      onChange(toggleSchool(selected, school, teams, sports));
    } catch {
      setFailure(`Could not add ${school.short_name}. Try again.`);
    } finally {
      setBusy(null);
    }
  };

  const row = (s: School) => {
    const on = isPicked(s, selected);
    const place = placeLine(s);
    const meta =
      busy === s.school_id ? 'Adding…' : [place, conferenceLine(s)].filter(Boolean).join(' · ');
    return (
      <TeamTheme key={s.school_id} team={s.theme_team_id ?? NEUTRAL_TEAM_KEY}>
        <PickRow
          badge={(s.abbreviation || s.short_name.slice(0, 3)).toUpperCase()}
          title={s.short_name}
          meta={meta || null}
          selected={on}
          accessibilityLabel={`${s.short_name}${place ? `, ${place}` : ''}, ${on ? 'remove from' : 'add to'} favorites`}
          onPress={() => void pick(s)}
        />
      </TeamTheme>
    );
  };

  return (
    <View>
      <Text color="muted" variant="sub" style={{ marginBottom: theme.spacing.sm }}>
        Picking a school adds its teams in these sports.
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: theme.spacing.sm }}>
        {PICKER_SPORTS.map((s) => (
          <Chip
            key={s}
            label={SPORT_LABEL[s]}
            selected={sports.includes(s)}
            onPress={() => toggleSport(s)}
          />
        ))}
      </View>
      <TextField
        placeholder="Search schools"
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
        accessibilityLabel="Search schools"
      />
      {failure ? <Notice tone="error">{failure}</Notice> : null}

      {searching ? (
        <View style={{ marginBottom: theme.spacing.xl }}>
          {question ? <SectionHeader title={question} /> : null}
          {search.isPending ? <Loading /> : null}
          {search.isError ? (
            <ErrorNotice
              error={search.error}
              message="Could not search schools."
              onRetry={search.refetch}
            />
          ) : null}
          {(search.data ?? []).map(row)}
          {search.data && search.data.length === 0 ? (
            <Text color="muted" variant="sub">
              No schools match “{query.trim()}”.
            </Text>
          ) : null}
        </View>
      ) : (
        <View style={{ marginBottom: theme.spacing.xl }}>
          {directory.isPending ? <Loading /> : null}
          {directory.isError ? (
            <ErrorNotice
              error={directory.error}
              message="Could not load schools."
              onRetry={directory.refetch}
            />
          ) : null}
          {sections.map((sec) => {
            const isOpen = open.has(sec.key);
            const picked = sec.schools.filter((s) => isPicked(s, selected)).length;
            return (
              <View key={sec.key}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isOpen }}
                  accessibilityLabel={`${sec.title}, ${sec.schools.length} schools`}
                  onPress={() =>
                    setOpen((cur) => {
                      const next = new Set(cur);
                      if (next.has(sec.key)) next.delete(sec.key);
                      else next.add(sec.key);
                      return next;
                    })
                  }
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingVertical: theme.spacing.md,
                  }}
                >
                  <Text variant="bodyStrong">{sec.title}</Text>
                  <Text color="muted" variant="caption">
                    {picked ? `${picked} picked · ` : ''}
                    {sec.schools.length} {isOpen ? '▴' : '▾'}
                  </Text>
                </Pressable>
                {isOpen ? sec.schools.map(row) : null}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}
