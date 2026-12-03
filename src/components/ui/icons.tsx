import type { SVGProps } from "react";

function Svg(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    />
  );
}

export const IconSearch = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></Svg>
);

export const IconPlus = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><path d="M12 5v14M5 12h14"/></Svg>
);

export const IconTicket = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><path d="M3 9a2 2 0 0 0 0 6v3h18v-3a2 2 0 0 1 0-6V6H3z"/><path d="M14 6v12" stroke-dasharray="2 2"/></Svg>
);

export const IconChat = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l1-4.5A8 8 0 1 1 21 12z"/></Svg>
);

export const IconUser = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></Svg>
);

export const IconCar = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><path d="M5 16V11l2-5h10l2 5v5"/><path d="M3 16h18v3H3z"/><circle cx="7.5" cy="16" r="1"/><circle cx="16.5" cy="16" r="1"/></Svg>
);

export const IconShield = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/></Svg>
);

export const IconAlert = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><path d="M12 3 2 20h20z"/><path d="M12 10v5M12 18h.01"/></Svg>
);

export const IconPin = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/></Svg>
);

export const IconCheck = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><path d="m5 12.5 4.5 4.5L19 7.5"/></Svg>
);

export const IconStar = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><path d="m12 3 2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 17l-5.6 3 1.3-6.2L3 9.5l6.3-.7z"/></Svg>
);

export const IconArrowLeft = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}><path d="M19 12H5M11 6l-6 6 6 6"/></Svg>
);
