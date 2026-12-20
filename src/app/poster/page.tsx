import type { Metadata } from "next";
import { PosterMaker } from "./poster-maker";

export const metadata: Metadata = {
  title: "Album poster maker · Beautiful Canoe",
  description: "Turn up to six favourite albums into a custom infographic: track lengths, song popularity, tempo, vocabulary and words per minute.",
};

export default function PosterPage() {
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <div className="logo">
            BEAUTIFUL<span>/</span>CANOE
          </div>
          <div className="meta">Album poster maker</div>
        </div>
      </header>
      <section className="band">
        <div className="wrap">
          <h1 className="pitch">Your favourite albums, side by side.</h1>
          <p className="src lede">Pick up to six albums, or fill them from your Last.fm, and get a custom infographic that compares them. Download it free at A4 or A3, with high-quality printed copies to order coming soon.</p>
          <PosterMaker />
        </div>
      </section>
    </>
  );
}
