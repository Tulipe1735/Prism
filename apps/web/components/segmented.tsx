/** An iOS segmented control: one pressed button per option. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  disabled = false,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | undefined;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="grid auto-cols-fr grid-flow-col gap-0.5 rounded-[9px] bg-surface p-0.5 text-foreground"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className="h-8 rounded-[7px] text-[13px] font-medium transition-[background-color,box-shadow] duration-200 disabled:opacity-50 aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:shadow-[0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] dark:aria-pressed:bg-[#636366]"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
