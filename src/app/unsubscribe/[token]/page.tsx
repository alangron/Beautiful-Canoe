import type { Metadata } from "next";
import { Suspense } from "react";
import { setSubscription } from "@/app/actions";

export const metadata: Metadata = { title: "Email settings · Beautiful Canoe", robots: { index: false } };

async function Content({ params, searchParams }: PageProps<"/unsubscribe/[token]">) {
  const { token } = await params;
  const { done } = await searchParams;
  return (
    <div className="wrap narrow">
      {done === "off" ? (
        <>
          <h1 className="pitch">You&apos;re unsubscribed.</h1>
          <p className="src">No more weekly emails. Your issue page still updates every week.</p>
        </>
      ) : done === "on" ? (
        <>
          <h1 className="pitch">Welcome back.</h1>
          <p className="src">Your issue will arrive by email every Saturday.</p>
        </>
      ) : (
        <>
          <h1 className="pitch">Stop the weekly email?</h1>
          <p className="src">Your issue page keeps working either way.</p>
        </>
      )}
      <form action={setSubscription} className="signup">
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="on" value={done === "off" ? "1" : "0"} />
        <button type="submit">{done === "off" ? "Resubscribe" : "Unsubscribe"}</button>
      </form>
      <p className="src">
        <a href={`/issue/${token}`}>Go to your issue</a>
      </p>
    </div>
  );
}

export default function UnsubscribePage(props: PageProps<"/unsubscribe/[token]">) {
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <div className="logo">
            BEAUTIFUL<span>/</span>CANOE
          </div>
        </div>
      </header>
      <section className="band">
        <Suspense>
          <Content {...props} />
        </Suspense>
      </section>
    </>
  );
}
