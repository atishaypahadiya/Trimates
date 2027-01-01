export const Tool = ({ small, children }) => (
  <button className={cx('tool', small ? 'h-8 px-3' : 'h-9 px-4')}>{children}</button>
);

const TEXT = { md: 'text-sm', sm: 'text-[13px]' };
export const Label = ({ size = 'md', ...rest }) => <label className={cx('label', TEXT[size])} {...rest} />;
