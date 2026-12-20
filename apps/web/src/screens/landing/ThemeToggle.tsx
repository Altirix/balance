import { toggleTheme, useTheme } from '../../features/theme/theme';
import { t } from '../../i18n';
import { HeaderButton } from '../../components/HeaderButton';
import { MoonIcon, SunIcon } from '../../components/icons';

/**
 * Switches light and dark (boards Landing, LandingDark, Desktop). Shows the moon in light theme
 * and the sun in dark, as the boards draw it. The pick is kept on this device.
 */
export function ThemeToggle() {
  const theme = useTheme();
  return (
    <HeaderButton
      label={t.screens.landing.switchTheme}
      Icon={theme === 'dark' ? SunIcon : MoonIcon}
      onClick={toggleTheme}
    />
  );
}
