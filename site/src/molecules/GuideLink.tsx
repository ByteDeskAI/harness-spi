import type { ReactElement } from 'react';
import { Icon, type IconName } from '../atoms/Icon';

export interface Guide {
  icon: IconName;
  href: string;
  title: string;
  detail: string;
}
export function GuideLink({ href, icon, title, detail }: Guide): ReactElement {
  return (
    <a className="guide" href={href}>
      <span className="guide-icon">
        <Icon name={icon} size={24} />
      </span>
      <Icon name="arrow" size={19} />
      <h3>{title}</h3>
      <p>{detail}</p>
    </a>
  );
}
