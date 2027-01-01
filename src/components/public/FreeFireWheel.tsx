import { useId, type Ref } from "react";

type Prize = { key: string; label: string; image?: string | null };

const storefrontProducts: Prize[] = [
  { key: "3-in-1", label: "VIP 3 IN 1", image: "/images/packages/freefire-3in1-transparent.webp" },
  { key: "diamonds-100", label: "100 Diamonds", image: "/images/packages/ff-100.webp" },
  { key: "weekly", label: "Weekly", image: "/images/packages/freefire-weekly-transparent.webp" },
  { key: "monthly", label: "Monthly", image: "/images/packages/freefire-monthly-transparent.webp" },
  { key: "weekly-lite", label: "Weekly Lite", image: "/images/packages/ff-weeklylite.webp" },
];

const [bundle, diamonds, weekly, monthly, weeklyLite] = storefrontProducts;
const vipProducts: Prize[] = [
  { key: "diamonds-11500", label: "11,500 Diamonds", image: "/images/packages/ff-11500.webp" },
  { key: "diamonds-512", label: "512 Diamonds", image: diamonds.image },
  weekly, bundle, monthly,
  { ...weekly, key: "weekly-2", label: "Weekly ×2" },
];

const liteProducts: Prize[] = [
  { ...weeklyLite, key: "weekly-lite-2", label: "Weekly Lite ×2" },
  diamonds, weeklyLite,
  { key: "diamonds-25", label: "25 Diamonds", image: "/images/packages/ff-25.webp" },
  weekly, bundle, monthly,
];

export function wheelAngle(vip: boolean, lite: boolean, key: string, fallbackIndex: number) {
  const products = vip ? vipProducts : lite ? liteProducts : storefrontProducts;
  const position = products.findIndex(product => product.key === key);
  const segment = position >= 0 ? position : Math.max(0, fallbackIndex) % products.length;
  return -segment * 360 / products.length;
}

export function startWheel(rotor: SVGGElement) {
  const lapMs = 1600;
  const rampMs = 800;
  const rampAngle = 180 * rampMs / lapMs;
  const pictures = Array.from(rotor.querySelectorAll<SVGGElement>("[data-wheel-picture]"));
  // Counter-rotate the artwork on the same timeline so it stays upright.
  function rotate(from: number, to: number, options: KeyframeAnimationOptions) {
    return [rotor, ...pictures].map((element, index) => {
      const direction = index === 0 ? 1 : -1;
      return element.animate([
        { transform: `rotate(${direction * from}deg)` },
        { transform: `rotate(${direction * to}deg)` },
      ], options);
    });
  }
  const ramp = rotate(0, rampAngle, { duration: rampMs, easing: "cubic-bezier(.3333,0,.6667,.3333)" });
  const coast = rotate(rampAngle, rampAngle + 360, { delay: rampMs, duration: lapMs, iterations: Infinity });
  let landing: Animation[] = [];
  return {
    cancel() {
      for (const animation of [...ramp, ...coast, ...landing]) animation.cancel();
    },
    async land(target: number) {
      await ramp[0].finished;
      const progress = coast[0].effect?.getComputedTiming().progress ?? 0;
      const current = rampAngle + progress * 360;
      // Keep the braking distance between one and two laps, even after a slow response.
      const distance = 360 + ((target - current) % 360 + 360) % 360;
      landing = rotate(current, current + distance, {
        duration: distance * lapMs / 180,
        easing: "cubic-bezier(.4,.8,.6,1)",
        fill: "forwards",
      });
      for (const animation of coast) animation.cancel();
      await landing[0].finished;
    },
  };
}

export function FreeFireWheel({ vip = false, lite = false, prizes = [], revealed = false, winningKey, rotorRef }: {
  vip?: boolean;
  lite?: boolean;
  revealed?: boolean;
  prizes?: readonly Prize[];
  winningKey?: string | null;
  rotorRef?: Ref<SVGGElement>;
}) {
  const id = useId().replace(/:/g, "");
  const products = vip ? vipProducts : lite ? liteProducts : storefrontProducts;
  const count = products.length;
  const step = 360 / count;
  const index = prizes.findIndex(prize => prize.key === winningKey);
  const previewIndex = products.findIndex(product => product.key === winningKey);
  const winningSegment = previewIndex >= 0 ? previewIndex : index % count;
  const angle = winningSegment < 0 ? 0 : -winningSegment * step;
  const correction = -angle;
  const half = step * Math.PI / 360;
  const edgeX = 143 * Math.sin(half);
  const edgeY = -143 * Math.cos(half);
  const size = lite ? 52 : 64;
  const winner = prizes[index];
  return <svg viewBox="-160 -162 320 322" role="img" aria-label={vip ? "Free Fire VIP lucky draw prize wheel" : lite ? "កង់រង្វាន់កាតសំណាង Free Fire" : "Free Fire lucky draw prize wheel"} style={{ display: "block", width: "100%", height: "100%", maxHeight: "min(85vw, 430px)" }}>
    <defs>
      {["#063bc1", "#7c08bb"].map((color, i) => <radialGradient id={id+i} key={color}><stop stopColor={color}/><stop offset="1" stopColor={i ? "#380465" : "#03174d"}/></radialGradient>)}
      <radialGradient id={id+"jackpot"}><stop stopColor="#df260d"/><stop offset="1" stopColor="#630013"/></radialGradient>
      <linearGradient id={id+"gold"} x2="0" y2="1"><stop stopColor="#fff9ae"/><stop offset=".35" stopColor="#ffa600"/><stop offset=".65" stopColor="#fff295"/><stop offset="1" stopColor="#bc5800"/></linearGradient>
    </defs>
    <circle r="156" fill={`url(#${id}gold)`} stroke="#ffcd59" strokeWidth="2"/>
    {Array.from({ length: 36 }, (_, i) => <circle key={i} cy="-150" r="2.7" fill="#fffbdc" transform={`rotate(${10*i})`}/>)}
    <g ref={rotorRef} style={{ transform: `rotate(${angle}deg)`, transformOrigin: "0 0" }}>
      <circle r="143" fill={`url(#${id}0)`}/>
      {Array.from({ length: count }, (_, i) => {
        const product = products[i];
        const prize = revealed && winningSegment === i && winner
          ? { ...winner, image: winner.image || product.image }
          : product;
        const jackpot = vip && prize?.key === "diamonds-11500";
        return <g key={i} transform={`rotate(${i*step})`}>
        {<path d={`M0 0 L${-edgeX} ${edgeY} A143 143 0 0 1 ${edgeX} ${edgeY} Z`} fill={`url(#${id}${vip && i === 0 ? "jackpot" : vip && i === 3 ? 0 : vip && i >= 4 ? (i+1)%2 : i%2})`} stroke="#ffc24d" strokeWidth="1.7"/>}
        <g transform={`translate(0,-95) rotate(${-i*step})`}>
          <g data-wheel-picture="" style={{ transform: `rotate(${correction}deg)` }}>
          {jackpot ? <>
            <image href={prize.image || vipProducts[0].image || undefined} x="-32" y="-27" width="64" height="44"/>
            <text textAnchor="middle" fill="#ffe276" stroke="#301206" strokeWidth="1.8" paintOrder="stroke" fontWeight="900">
              <tspan x="0" y="26" fontSize="15">11,500</tspan>
              <tspan x="0" y="37" fontSize="9">DIAMONDS</tspan>
            </text>
          </> : vip && (prize?.key === "weekly-2" || prize?.key === "diamonds-512") ? <>
            <image href={prize.image || undefined} x="-31" y="-36" width="62" height="54"/>
            <text textAnchor="middle" stroke="#10132b" strokeWidth="2" paintOrder="stroke" fontWeight="900">
              <tspan x="0" y="23" fill="#ffe276" fontSize="16">{prize.key === "weekly-2" ? "×2" : "512"}</tspan>
              <tspan x="0" y="35" fill="white" fontSize="10">{prize.key === "weekly-2" ? "WEEKLY" : "DIAMONDS"}</tspan>
            </text>
          </> : prize ? <>
          {prize.image && <image href={prize.image} x={-size/2} y={-size*.62} width={size} height={size}/>}
          <text y={size*.56} textAnchor="middle" fill={vip && i === 0 ? "#ffe276" : "white"} stroke="#170c20" strokeWidth="2" paintOrder="stroke" fontSize={vip && i === 0 ? 10 : Math.min(13,size/5)} fontWeight="900">{prize.label}</text>
          </> : <text textAnchor="middle" dominantBaseline="central" fontSize="30" fontWeight="900" fill="#ffe9a0">?</text>}
          </g>
        </g>
      </g>; })}
    </g>
    <circle r="44" fill="#100e22" stroke={`url(#${id}gold)`} strokeWidth="5"/>
    <image href="/images/riel-emblem-logo.webp" x="-37" y="-37" width="74" height="74"/>
    <path d="M-12 -157 L12 -157 L15 -151 L0 -124 L-15 -151 Z" fill="#ee2715" stroke="#ffdd70" strokeWidth="3"/>
  </svg>;
}
