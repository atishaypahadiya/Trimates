export const Button = ({ small, className, ...rest }) => (
  <button className={cx('inline-flex items-center gap-2 whitespace-nowrap rounded bg-brand text-sm text-white', small ? 'h-8 px-3' : 'h-10 px-4', className)} {...rest} />
);
