import { version } from "../package.json";

export function ProjectLink() {
  return (
    <a
      className="project-link"
      href="https://github.com/nirrotsh/sharedraw"
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`ShareDraw v${version} on GitHub (opens in a new tab)`}
      title="View ShareDraw on GitHub"
    >
      <img src="/github.svg" width="18" height="18" alt="" />v{version}
    </a>
  );
}
