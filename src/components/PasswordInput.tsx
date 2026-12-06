import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export interface PasswordInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
    containerClassName?: string;
    containerStyle?: React.CSSProperties;
    buttonClassName?: string;
    iconSize?: number;
}

export const PasswordInput = React.forwardRef<HTMLInputElement, PasswordInputProps>(
    (
        {
            className = '',
            style,
            containerClassName = '',
            containerStyle,
            buttonClassName = '',
            iconSize = 18,
            disabled,
            ...props
        },
        ref
    ) => {
        const [showPassword, setShowPassword] = useState(false);

        return (
            <div
                className={`relative w-full ${containerClassName}`.trim()}
                style={containerStyle}
            >
                <input
                    ref={ref}
                    type={showPassword ? 'text' : 'password'}
                    // When shown as text, mobile keyboards would otherwise
                    // capitalise or autocorrect the password.
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={disabled}
                    className={className}
                    style={{
                        ...style,
                        paddingRight: style?.paddingRight ?? '2.75rem',
                    }}
                    {...props}
                />
                <button
                    type="button"
                    disabled={disabled}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    title={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword(prev => !prev)}
                    className={`absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-md flex items-center justify-center cursor-pointer ${buttonClassName}`.trim()}
                    style={{ color: 'var(--ff-text-muted)' }}
                >
                    {showPassword ? <EyeOff size={iconSize} /> : <Eye size={iconSize} />}
                </button>
            </div>
        );
    }
);

PasswordInput.displayName = 'PasswordInput';
