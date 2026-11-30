import { motion } from "framer-motion";
import logoDark from "@/assets/bijli-logo.png";
import logoLight from "@/assets/bijli-logo-light.png";

/**
 * Full-screen splash shown for a beat when the app first mounts. Both wordmarks are rendered and
 * CSS picks the right one, so the first painted frame is correct even before JS knows the theme.
 * The logo is static (no fade-in): on Android the OS launch surface shows the same wordmark, so a
 * fade-in would make the handoff look like a second splash. Only the exit fade is animated.
 */
export function SplashScreen() {
  return (
    <motion.div
      className="fixed inset-0 z-50 grid place-items-center bg-background"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.35, ease: "easeOut" }}
    >
      <div className="w-44">
        <img src={logoDark} alt="Bijli" className="w-full dark:hidden" />
        <img src={logoLight} alt="" aria-hidden className="hidden w-full dark:block" />
      </div>
    </motion.div>
  );
}
