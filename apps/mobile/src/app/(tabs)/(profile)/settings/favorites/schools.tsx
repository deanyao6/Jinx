import React from 'react';

import { Loading } from '@/components/Loading';
import { SettingsFrame } from '@/features/account/ui/SettingsFrame';
import { useFavoriteTeams, useSetFavoriteTeams } from '@/features/profile/queries';
import { useDevPickerParams } from '@/features/schools/devParams';
import { SchoolPicker } from '@/features/schools/SchoolPicker';

/**
 * Settings > Favorites > Add a team > College. The same school picker as onboarding, saving as
 * it goes like the pros' team list beside it: a pick changes the favorites at once.
 */
export default function SchoolsRoute() {
  const favorites = useFavoriteTeams();
  const setFavorites = useSetFavoriteTeams();
  const devPicker = useDevPickerParams();
  return (
    <SettingsFrame title="College" fallback="/settings/favorites/league?mode=teams">
      {favorites.data ? (
        <SchoolPicker
          selected={favorites.data}
          onChange={(teams) => setFavorites.mutate(teams)}
          {...devPicker}
        />
      ) : (
        <Loading label="Loading your teams…" />
      )}
    </SettingsFrame>
  );
}
