import { ProjectLink } from "./ProjectLink";

export function Brand() {
  return (
    <span className="row">
      <a href="/" className="brand">
        <img src="/mark.svg" width="34" alt="" />
        ShareDraw
      </a>
      <ProjectLink />
    </span>
  );
}
export function Poster() {
  return (
    <section className="poster">
      <Brand />
      <div>
        <div className="eyebrow">System design interviews</div>
        <h1>
          Think together.
          <br />
          Draw it out.
        </h1>
        <svg viewBox="0 0 470 190" className="sketch" aria-hidden="true">
          <g
            fill="none"
            stroke="#25473e"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M110 91l60 -2 -9 -6m9 6 -9 7M288 89C336 89 301 34 352 33l-8 -6m8 6 -8 6M288 88C336 88 301 145 352 145l-8 -6m8 6 -8 6" />
            <rect
              x="3"
              y="64"
              width="106"
              height="56"
              rx="13"
              fill="#fffdf6"
              transform="rotate(-3 56 92)"
            />
            <rect
              x="178"
              y="56"
              width="110"
              height="66"
              rx="13"
              fill="#acf1cd"
              transform="rotate(2 230 90)"
            />
            <rect
              x="360"
              y="8"
              width="104"
              height="52"
              rx="13"
              fill="#ffe6a6"
            />
            <path
              fill="#d6d7fc"
              d="M361 129v32c0 18 102 18 102 0v-32c0-17-102-17-102 0Z"
            />
            <path d="M361 129c0 17 102 17 102 0" />
          </g>
          <g textAnchor="middle" fontSize="17" fontWeight="600" fill="#213f34">
            <text x="56" y="98">
              Client
            </text>
            <text x="233" y="96">
              API
            </text>
            <text x="412" y="40">
              Cache
            </text>
            <text x="412" y="161">
              Store
            </text>
          </g>
          <path
            d="M245 116l6 25 6-10 13-5Z"
            stroke="white"
            strokeWidth="2"
            fill="#e66e3d"
          />
          <rect x="262" y="136" width="54" height="26" rx="7" fill="#c85023" />
          <text fill="white" x="273" y="154" fontSize="14">
            Alex
          </text>
        </svg>
      </div>
      <small>One canvas for the whole conversation.</small>
    </section>
  );
}
