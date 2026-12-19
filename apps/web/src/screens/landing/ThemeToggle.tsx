import { toggleTheme, useTheme } from '../../features/theme/theme';
import { t } from '../../i18n';
import { MoonIcon, SunIcon } from '../../components/icons';

/**
 * Switches light and dark (boards Landing, LandingDark, Desktop). Shows the moon in light theme
 * and the sun in dark, as the boards draw it. The pick is kept on this device.
 */
export function ThemeToggle() {
  const theme = useTheme();
  const Icon = theme === 'dark' ? SunIcon : MoonIcon;
  return (
    <button
      type="button"
      className="icon-button icon-button--framed theme-toggle"
      aria-label={t.screens.landing.switchTheme}
      onClick={toggleTheme}
    >
      <Icon className="theme-toggle__icon" />
    </button>
  );
}
