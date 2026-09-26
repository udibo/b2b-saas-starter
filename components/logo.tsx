/**
 * The product's mark, drawn in the current text color so it follows the theme
 * and the color of whatever holds it. It is decorative: show the product's
 * name beside it. Replace the path with your own mark.
 */
export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
      className={className}
    >
      <path
        fillRule="evenodd"
        d="M9 2h14a7 7 0 0 1 7 7v14a7 7 0 0 1-7 7H9a7 7 0 0 1-7-7V9a7 7 0 0 1 7-7Zm7 7a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z"
      />
    </svg>
  );
}
