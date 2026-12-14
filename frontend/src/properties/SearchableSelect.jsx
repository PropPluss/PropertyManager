import { useEffect, useRef, useState } from 'react'

function normalizeSearch(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('ro')
}

export function SearchableSelect({ id, options, value, onChange, disabled, ...attributes }) {
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState(null)
  const [activeIndex, setActiveIndex] = useState(-1)
  const activeOption = useRef(null)
  const listId = `${id}-options`
  const open = expanded && !disabled
  const selectedLabel = options.find(option => option.value === value)?.label ?? (value ? `${value} (valoare salvată)` : '')
  const search = normalizeSearch(query ?? '').trim()
  const matches = search ? options.filter(option => normalizeSearch(option.label).includes(search)) : options

  useEffect(() => {
    if (open) activeOption.current?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex])

  function close() {
    setExpanded(false)
    setQuery(null)
    setActiveIndex(-1)
  }

  function select(option) {
    onChange(option.value)
    close()
  }

  function handleKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setExpanded(true)
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex((index) => {
        if (!matches.length) return -1
        if (index < 0) return step > 0 ? 0 : matches.length - 1
        return Math.max(0, Math.min(index + step, matches.length - 1))
      })
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      const option = matches[activeIndex] ?? (matches.length === 1 ? matches[0] : null)
      if (option) select(option)
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      close()
    }
  }

  return (
    <div className="property-combobox">
      <input
        {...attributes}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && matches[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        disabled={disabled}
        value={query ?? selectedLabel}
        onFocus={(event) => {
          event.target.select()
          setExpanded(true)
        }}
        onClick={(event) => {
          if (query === null && value) event.target.select()
          setExpanded(true)
        }}
        onBlur={close}
        onChange={(event) => {
          setQuery(event.target.value)
          setActiveIndex(-1)
          setExpanded(true)
        }}
        onKeyDown={handleKeyDown}
      />
      {open && (
        <div className="property-combobox-popup">
          <ul id={listId} role="listbox" aria-labelledby={`${id}-label`}>
            {matches.map((option, index) => (
              <li
                key={option.value}
                id={`${listId}-${index}`}
                ref={index === activeIndex ? activeOption : undefined}
                role="option"
                aria-selected={value === option.value}
                data-active={index === activeIndex ? '' : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(option)}
              >
                {option.label}
              </li>
            ))}
          </ul>
          {matches.length === 0 && <p role="status">Niciun rezultat.</p>}
        </div>
      )}
    </div>
  )
}
