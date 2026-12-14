import styled from 'styled-components';

export const Fragments = styled.div`
    display: flex;
    flex-flow: row wrap;
    gap: 16px;
`;

export const Fragment = styled.div`
    flex: 1;
    max-width: 250px;
    min-width: 200px;
    background: #eee;
    border-radius: 8px;
    overflow: hidden;
    display: flex;
    flex-flow: column;
`;

export const FragmentAction = styled.button`
    padding: 0;
    border: 0;
    background: transparent;
    text-align: start;
    cursor: pointer;

    &:hover {
        background: ${({ theme }) => theme.colors?.primary100 || '#eaeaff'};
    }
`;

export const FragmentCopy = styled(FragmentAction)`
    padding: 8px;
    color: #242424;
`;

export const FragmentTitle = styled.h4`
    font-size: 18px;
    color: #242424;
`;
export const Description = styled.span`
    display: block;
    margin-top: 8px;
    color: #242424;
    opacity: 0.75;
`;

export const Preview = styled.img`
    max-width: 100%;
    margin-top: 8px;
    height: auto;
`;

export const Block = styled.div`
    display: flex;
    flex-flow: row;
`;

export const FragmentContent = styled.span`
    display: block;
    padding: 8px;
`;
