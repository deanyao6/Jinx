import { useLocalSearchParams } from 'expo-router';

/**
 * Development builds only: `?schoolQuery=miami` fills the picker's search and
 * `?openConference=big-ten` opens one section, so a scripted simulator walk can show both
 * (the simulator takes no scripted taps; STATE.md trap 9). Release builds ignore them.
 */
export function useDevPickerParams(): { initialQuery?: string; initialOpen?: string } {
  const { schoolQuery, openConference } = useLocalSearchParams<{
    schoolQuery?: string;
    openConference?: string;
  }>();
  if (!__DEV__) return {};
  return {
    ...(schoolQuery ? { initialQuery: schoolQuery } : {}),
    ...(openConference ? { initialOpen: openConference } : {}),
  };
}
