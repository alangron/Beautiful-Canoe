import type { Metadata } from "next";
import { stripeConfigured } from "@/lib/print/stripe";
import { prodigiConfigured } from "@/lib/prodigi";
import { PosterMaker } from "./poster-maker";

export const metadata: Metadata = {
  title: "Custom album infographic · Beautiful Canoe",
  description: "Turn up to six favourite albums into a custom infographic: track lengths, song popularity, tempo, vocabulary and words per minute.",
};

export default function PosterPage() {
  const prints = stripeConfigured() && prodigiConfigured();
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <div className="logo">
            BEAUTIFUL<span>/</span>CANOE
          </div>
          <div className="meta">Custom album infographic</div>
        </div>
      </header>
      <section className="band">
        <div className="wrap">
          <h1 className="pitch">Your favourite albums, side by side.</h1>
          <p className="src lede">Pick up to six albums, or fill them from your Last.fm, and get a custom infographic that compares them.{prints ? " Order it as a high-quality A4 or A3 print, delivered to your door." : " High-quality A4 and A3 prints to order, coming soon."}</p>
          <PosterMaker printsEnabled={prints} />
        </div>
      </section>
    </>
  );
}
