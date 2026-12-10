import Link from "@docusaurus/Link";
import useBaseUrl from "@docusaurus/useBaseUrl";

export default function ManualLogo() {
  const logo = useBaseUrl("img/logo.svg");
  const intelligenceMark = useBaseUrl("img/pyratz-intelligence-mark.svg");

  return (
    <Link
      to="/"
      className="navbar__brand rooms-doc-brand"
      aria-label="Paseo Rooms Manual"
    >
      <img src={logo} width={34} height={34} alt="" />
      <span className="rooms-doc-brand-label">
        <span className="rooms-doc-product-name">Paseo Rooms</span>
        <span className="rooms-doc-suite">
          <span
            className="rooms-doc-suite-mark"
            style={{ maskImage: `url(${intelligenceMark})` }}
            aria-hidden="true"
          />
          Pyratz Intelligence
        </span>
      </span>
    </Link>
  );
}
